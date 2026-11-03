import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInProblem } from "../../src/components/auth/authErrors";

// Security week 1, audit CR-S1: unifiedSignIn checks passwords on the server, where Supabase's own
// limit sees the Worker's address, never the visitor's. The throttle (sign_in_attempts, migration 0027;
// src/lib/auth/signInThrottle.server.ts) refuses after 5 failures per identifier, or per address 100
// (IPv4, often shared by a mobile carrier) or 20 (an IPv6 /64, or an unreadable address), in 15
// minutes, before any lookup, and answers a name nobody has exactly like a real one. Here against an
// in-memory sign_in_attempts and fake sign-in backends.

type Row = {
  id: string;
  subject_hash: string;
  ip_hash: string;
  succeeded: boolean;
  created_at: string;
};
const attempts: Row[] = [];
let insertError: { code?: string; message?: string } | null = null;
let clock = Date.parse("2026-11-03T12:00:00Z");
let seq = 0;

/** sign_in_attempts as PostgREST would answer the throttle's few queries. */
function attemptsTable() {
  const filters: Array<(r: Row) => boolean> = [];
  let mode: "select" | "insert" | "update" | "delete" = "select";
  let patch: Partial<Row> = {};
  let inserted: Row | null = null;
  let limit = Infinity;
  const chain: Record<string, unknown> = {
    select: () => chain,
    insert: (row: Omit<Row, "id" | "created_at">) => {
      mode = "insert";
      if (!insertError) {
        inserted = { ...row, id: `att-${++seq}`, created_at: new Date(clock).toISOString() };
        attempts.push(inserted);
      }
      return chain;
    },
    update: (p: Partial<Row>) => {
      mode = "update";
      patch = p;
      return chain;
    },
    delete: () => {
      mode = "delete";
      return chain;
    },
    eq: (col: keyof Row, val: unknown) => {
      filters.push((r) => r[col] === val);
      return chain;
    },
    gte: (col: keyof Row, val: string) => {
      filters.push((r) => String(r[col]) >= val);
      return chain;
    },
    order: () => chain,
    limit: (n: number) => {
      limit = n;
      return chain;
    },
    single: () =>
      Promise.resolve(
        insertError
          ? { data: null, error: insertError }
          : { data: { id: inserted!.id }, error: null },
      ),
    then: (res: (v: unknown) => unknown) => {
      const hit = attempts.filter((r) => filters.every((f) => f(r)));
      if (mode === "update") hit.forEach((r) => Object.assign(r, patch));
      if (mode === "delete") hit.forEach((r) => attempts.splice(attempts.indexOf(r), 1));
      return Promise.resolve({
        data: mode === "select" ? hit.slice(0, limit) : null,
        error: null,
      }).then(res);
    },
  };
  return chain;
}

// The rest of the database unifiedSignIn reads: one creator, @amina; no brand.
const CREATOR_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
function otherTable(table: string) {
  let handle = "";
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "eq", "neq", "in", "order", "limit"]) chain[op] = () => chain;
  chain.ilike = (_: string, v: string) => {
    handle = v;
    return chain;
  };
  chain.maybeSingle = () =>
    Promise.resolve({
      data: table === "profiles" && handle === "amina" ? { id: CREATOR_ID } : null,
      error: null,
    });
  return chain;
}
const admin = {
  from: (table: string) => (table === "sign_in_attempts" ? attemptsTable() : otherTable(table)),
  auth: {
    admin: { getUserById: async () => ({ data: { user: { email: "amina@example.com" } } }) },
  },
};

let visitorIp = "197.248.10.1";
let brandAnswer = 401;
const brandCalls: string[] = [];
type AuthAnswer = (password: string) => { data: unknown; error: unknown };
const passwordCheck: AuthAnswer = (password) =>
  password === "right"
    ? { data: { session: { access_token: "at", refresh_token: "rt" } }, error: null }
    : {
        data: { session: null },
        error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" },
      };
let supabaseAnswer: AuthAnswer = passwordCheck;

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (d: unknown) => d;
    const builder = {
      middleware: () => builder,
      inputValidator: (v: (d: unknown) => unknown) => {
        validate = v;
        return builder;
      },
      handler: (fn: (a: { data: unknown }) => unknown) => (arg: { data?: unknown }) =>
        fn({ data: validate(arg.data) }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({ headers: new Headers({ "cf-connecting-ip": visitorIp }) }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: async ({ password }: { password: string }) => supabaseAnswer(password),
    },
  }),
}));
vi.mock("@/lib/sokosauti-sync.server", () => ({
  signedSokoSautiPost: async (_path: string, body: { username: string }) => {
    brandCalls.push(body.username);
    return new Response(null, { status: brandAnswer });
  },
  brandInternalEmail: async () => "brand@example.invalid",
}));

const throttle = await import("../../src/lib/auth/signInThrottle.server");
const { clientAddress, parseClientAddress } = await import("../../src/lib/auth/clientAddress");
const { unifiedSignIn } = await import("../../src/lib/brand-auth.functions");

const signIn = (identifier: string, password = "wrong") =>
  (unifiedSignIn as unknown as (a: { data: unknown }) => Promise<unknown>)({
    data: { identifier, password },
  });
async function outcome(identifier: string, password = "wrong"): Promise<string> {
  try {
    await signIn(identifier, password);
    return "ok";
  } catch (e) {
    const err = e as { message: string; code?: string };
    return `${err.code}: ${err.message}`;
  }
}
const CREDS = "credentials: Incorrect username or password";
const LOCKED = "rate_limited: Too many tries. Wait 15 minutes and try again.";

beforeEach(() => {
  attempts.length = 0;
  brandCalls.length = 0;
  insertError = null;
  brandAnswer = 401;
  supabaseAnswer = passwordCheck;
  visitorIp = "197.248.10.1";
  clock = Date.parse("2026-11-03T12:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only-throttle-secret");
  vi.stubEnv("SUPABASE_URL", "https://example.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-only-publishable");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the limits", () => {
  it("5 failures per identifier in 15 minutes, then the plain refusal", async () => {
    for (let i = 0; i < 5; i++) expect(await outcome("amina")).toBe(CREDS);
    expect(await outcome("amina")).toBe(LOCKED);
    // ...even with the right password: the window has to pass.
    expect(await outcome("amina", "right")).toBe(LOCKED);
    expect(signInProblem({ message: LOCKED.split(": ")[1], code: "rate_limited" })).toBe("rate");
  });

  it("the window is 15 minutes, and a refused attempt doesn't stretch it", async () => {
    for (let i = 0; i < 5; i++) await outcome("amina");
    for (let i = 0; i < 10; i++) expect(await outcome("amina")).toBe(LOCKED);
    expect(attempts).toHaveLength(5);
    clock += 15 * 60_000 + 1000;
    expect(await outcome("amina", "right")).toBe("ok");
  });

  it("one identifier however it is typed: @Amina, amina and AMINA share a window", async () => {
    for (const typed of ["@Amina", "amina", "AMINA", " amina", "@amina"])
      expect(await outcome(typed)).toBe(CREDS);
    expect(await outcome("amina")).toBe(LOCKED);
  });

  it("a brand name spelled with dots or dashes shares SokoSauti's window, as SokoSauti reads it (attack review ATK-L3)", async () => {
    // SokoSauti keeps only [a-z0-9_] of a brand username, so "a.cme" and "ac-me" are its "acme": each
    // spelling must not earn 5 more guesses here.
    for (const typed of ["a.cme", "ac-me", "A.C.M.E", "acme.", ".acme"])
      expect(await outcome(typed)).toBe(CREDS);
    expect(await outcome("acme")).toBe(LOCKED);
    expect(await outcome("a.c.m.e")).toBe(LOCKED);
    // Five reached SokoSauti; the locked ones never did.
    expect(brandCalls).toEqual(["a.cme", "ac-me", "a.c.m.e", "acme.", ".acme"]);
    expect(throttle.throttleSubject("@A.Mina")).toBe("amina");
    // An email keeps its dots: it is a different address, and Supabase reads it as typed.
    expect(throttle.throttleSubject(" A.Mina@Example.com ")).toBe("a.mina@example.com");
  });

  it("an address not confirmed yet counts like a wrong password, so the lock can't tell a right guess (attack review ATK-L2)", async () => {
    supabaseAnswer = (password) =>
      password === "right"
        ? {
            data: { session: null },
            error: { status: 400, code: "email_not_confirmed", message: "Email not confirmed" },
          }
        : passwordCheck(password);
    expect(await outcome("amina", "right")).toBe(CREDS);
    for (let i = 0; i < 4; i++) expect(await outcome("amina")).toBe(CREDS);
    // Without counting the right guess, the 6th try would still be let through.
    expect(await outcome("amina")).toBe(LOCKED);
  });

  it("an IPv6 subscriber (/64): 20 failures across names, then that /64 is refused; another isn't", async () => {
    visitorIp = "2c0f:fe38:2001:5::1";
    for (let i = 0; i < 20; i++) {
      visitorIp = `2c0f:fe38:2001:5::${i + 1}`;
      expect(await outcome(`name${i}`)).toBe(CREDS);
    }
    expect(await outcome("name20")).toBe(LOCKED);
    expect(await outcome("amina", "right")).toBe(LOCKED);
    visitorIp = "2c0f:fe38:2001:6::1";
    expect(await outcome("name21")).toBe(CREDS);
  });

  it("an IPv4 address many people share (mobile carriers): 20 strangers' wrong passwords don't lock out a right one", async () => {
    // Review R3: the per-address limit runs before the password check, and Kenyan carriers put many
    // subscribers behind one IPv4 address. 20 (SokoSauti's) refused a correct password here.
    for (let i = 0; i < 20; i++) expect(await outcome(`name${i}`)).toBe(CREDS);
    expect(await outcome("amina", "right")).toBe("ok");
    for (let i = 20; i < 100; i++) expect(await outcome(`name${i}`)).toBe(CREDS);
    // 100 failures from one IPv4 address in 15 minutes: that address is refused (spraying stays capped).
    expect(await outcome("name100")).toBe(LOCKED);
    expect(await outcome("amina", "right")).toBe(LOCKED);
    visitorIp = "41.90.1.2";
    expect(await outcome("name101")).toBe(CREDS);
  });

  it("an unreadable address shares one bucket with an IPv6 subscriber's limit, and the log warns before it fills", async () => {
    visitorIp = "";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 9; i++) expect(await outcome(`name${i}`)).toBe(CREDS);
    expect(warn.mock.calls.some((c) => String(c[0]).includes("unreadable"))).toBe(false);
    for (let i = 9; i < 20; i++) expect(await outcome(`name${i}`)).toBe(CREDS);
    expect(warn.mock.calls.some((c) => String(c[0]).includes("unreadable"))).toBe(true);
    expect(await outcome("name20")).toBe(LOCKED);
  });

  it("a success doesn't count as a failure", async () => {
    for (let i = 0; i < 4; i++) await outcome("amina");
    expect(await outcome("amina", "right")).toBe("ok");
    expect(await outcome("amina")).toBe(CREDS);
    expect(await outcome("amina")).toBe(LOCKED);
  });

  it("an outage gives no verdict and doesn't count (SokoSauti down, Supabase's own limit)", async () => {
    brandAnswer = 503;
    for (let i = 0; i < 8; i++)
      expect((await outcome("acme_brand")).startsWith("unavailable:")).toBe(true);
    supabaseAnswer = () => ({ data: { session: null }, error: { status: 429, message: "rate" } });
    for (let i = 0; i < 8; i++)
      expect((await outcome("amina")).startsWith("unavailable:")).toBe(true);
    expect(attempts).toHaveLength(0);
  });
});

describe("no account enumeration", () => {
  it("a name nobody has gets exactly the answers a real creator's handle gets, attempt by attempt", async () => {
    const real: string[] = [];
    const nobody: string[] = [];
    for (let i = 0; i < 7; i++) real.push(await outcome("amina"));
    for (let i = 0; i < 7; i++) nobody.push(await outcome("nobody_here"));
    expect(nobody).toEqual(real);
    expect(real).toEqual([CREDS, CREDS, CREDS, CREDS, CREDS, LOCKED, LOCKED]);
  });

  it("the throttle refuses before any lookup: a locked name never reaches SokoSauti", async () => {
    for (let i = 0; i < 5; i++) await outcome("nobody_here");
    expect(brandCalls).toHaveLength(5);
    await outcome("nobody_here");
    expect(brandCalls).toHaveLength(5);
  });

  it("the table holds keyed hashes only: no handle, email or address", async () => {
    await outcome("amina");
    await outcome("amina@example.com");
    visitorIp = "not an address";
    await outcome("nobody_here");
    const stored = JSON.stringify(attempts);
    expect(stored).not.toMatch(/amina|example|nobody|197\.248/);
    for (const r of attempts) {
      expect(r.subject_hash).toMatch(/^[0-9a-f]{32}$/);
      expect(r.ip_hash === "unknown" || /^[0-9a-f]{32}$/.test(r.ip_hash)).toBe(true);
    }
    expect(attempts.at(-1)!.ip_hash).toBe("unknown");
  });
});

describe("before migration 0027, and when the table fails", () => {
  it("a missing table steps aside (the build ships first) and says so in the log", async () => {
    insertError = { code: "PGRST205", message: "Could not find the table" };
    const log = vi.mocked(console.error);
    for (let i = 0; i < 7; i++) expect(await outcome("amina")).toBe(CREDS);
    expect(
      log.mock.calls.some((c) => String(c[0]).startsWith("[config] sign_in_attempts is missing")),
    ).toBe(true);
  });

  it("any other failure refuses the sign-in in plain words", async () => {
    insertError = { code: "08006", message: "connection failure" };
    expect(await outcome("amina", "right")).toBe(
      "unavailable: Sign-in is temporarily unavailable. Try again in a few minutes.",
    );
  });

  it("no secret, no sign-in (the log names the setting, the person never does)", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("LOGIN_THROTTLE_KEY", "");
    const out = await outcome("amina", "right");
    expect(out).toBe(
      "unavailable: Sign-in is temporarily unavailable. Try again in a few minutes.",
    );
    expect(out).not.toMatch(/KEY|SUPABASE/);
  });
});

describe("the visitor's address", () => {
  it("reads CF-Connecting-IP, else the last X-Forwarded-For hop", () => {
    expect(clientAddress(new Headers({ "cf-connecting-ip": "197.248.10.1" }))?.bucket).toBe(
      "197.248.10.1",
    );
    expect(clientAddress(new Headers({ "x-forwarded-for": "10.0.0.1, 41.90.1.2" }))?.bucket).toBe(
      "41.90.1.2",
    );
    expect(clientAddress(new Headers())).toBeNull();
    expect(clientAddress(null)).toBeNull();
  });

  it("an IPv6 address counts by its /64; IPv4-mapped as IPv4; the Worker's own address is unknown", () => {
    expect(parseClientAddress("2001:db8:1:2:3:4:5:6")?.bucket).toBe("2001:db8:1:2::/64");
    expect(parseClientAddress("2001:db8:1:2::9")?.bucket).toBe("2001:db8:1:2::/64");
    expect(parseClientAddress("::ffff:197.248.10.1")?.bucket).toBe("197.248.10.1");
    expect(parseClientAddress("2a06:98c0:3600::103")).toBeNull();
    expect(parseClientAddress("999.1.1.1")).toBeNull();
    expect(parseClientAddress("hello")).toBeNull();
  });

  it("keys are stable per value and differ per kind", async () => {
    const a = await throttle.keyedHash("user", "amina");
    expect(a).toBe(await throttle.keyedHash("user", "amina"));
    expect(a).not.toBe(await throttle.keyedHash("ip", "amina"));
    expect(throttle.throttleSubject("  @Amina ")).toBe("amina");
    expect(throttle.SIGN_IN_LIMITS).toEqual({
      identifier: { max: 5, windowMin: 15 },
      ipv4: { max: 100, windowMin: 15 },
      ipv6: { max: 20, windowMin: 15 },
      unknown: { max: 20, windowMin: 15 },
    });
    expect(parseClientAddress("197.248.10.1")?.family).toBe(4);
    expect(parseClientAddress("::ffff:197.248.10.1")?.family).toBe(4);
    expect(parseClientAddress("2001:db8:1:2::9")?.family).toBe(6);
  });
});
