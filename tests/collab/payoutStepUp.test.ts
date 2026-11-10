import { beforeEach, describe, expect, it, vi } from "vitest";

// Changing or removing a saved payout account needs the password or an emailed code. A code is
// stored only hashed, works once, for 10 minutes, with 5 tries; parallel guesses can't share a try.
const h = vi.hoisted(() => ({
  row: null as Record<string, any> | null,
  sent: [] as string[],
  locked: false,
  attempts: [] as string[],
  outcome: [] as string[],
  password: "right-password",
}));

vi.mock("@/lib/auth/signInThrottle.server", () => ({
  TOO_MANY_TRIES: "Too many tries. Wait 15 minutes and try again.",
  startSignInAttempt: vi.fn(async (_db: unknown, identifier: string) => {
    h.attempts.push(identifier);
    return {
      locked: h.locked,
      lockedBy: h.locked ? "identifier" : null,
      succeeded: async () => void h.outcome.push("succeeded"),
      forget: async () => void h.outcome.push("forget"),
    };
  }),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://creators.test/_serverFn", { headers: { "cf-connecting-ip": "203.0.113.9" } }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: async ({ password }: { password: string }) =>
        password === h.password
          ? { data: { user: { id: "u1" } }, error: null }
          : { data: { user: null }, error: { status: 400, message: "Invalid login credentials" } },
      signOut: async () => ({ error: null }),
    },
  }),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const table = () => {
    let op: "select" | "update" | "upsert" | "delete" = "select";
    let patch: Record<string, any> = {};
    const conds: Array<[string, unknown]> = [];
    const q: any = {
      select: () => q,
      eq: (k: string, v: unknown) => (conds.push([k, v]), q),
      update: (p: Record<string, any>) => ((op = "update"), (patch = p), q),
      upsert: async (p: Record<string, any>) => ((h.row = { ...p }), { error: null }),
      delete: () => ((op = "delete"), q),
      then: (res: (v: unknown) => void) => {
        if (op === "delete") h.row = null;
        res({ error: null });
      },
      maybeSingle: async () => {
        const match = h.row && conds.every(([k, v]) => k === "creator_id" || h.row![k] === v);
        if (op === "update") {
          if (!match) return { data: null, error: null };
          Object.assign(h.row!, patch);
          return { data: { creator_id: "u1" }, error: null };
        }
        return { data: h.row ? { ...h.row } : null, error: null };
      },
    };
    return q;
  };
  return {
    supabaseAdmin: {
      from: table,
      auth: { admin: { getUserById: async () => ({ data: { user: { email: "amina@example.com" } } }) } },
    },
  };
});
vi.mock("@/lib/email/enqueue.server", () => ({
  enqueueAppEmail: vi.fn(async (opts: { templateData: { code: string } }) => {
    h.sent.push(opts.templateData.code);
    return { ok: true };
  }),
}));

import {
  codeMatches,
  passwordMatches,
  requireStepUp,
  sendStepUpCode,
  StepUpRequired,
} from "@/lib/payout-stepup.server";

beforeEach(() => {
  h.row = null;
  h.sent = [];
  h.locked = false;
  h.attempts = [];
  h.outcome = [];
  process.env["SUPABASE_URL"] = "https://db.test";
  process.env["SUPABASE_PUBLISHABLE_KEY"] = "pk_test";
});

describe("the password check counts in the sign-in throttle", () => {
  it("records a right password as a success, keyed by the account's email", async () => {
    expect(await passwordMatches("u1", "right-password")).toBe(true);
    expect(h.attempts).toEqual(["amina@example.com"]);
    expect(h.outcome).toEqual(["succeeded"]);
  });

  it("counts a wrong password as a failure", async () => {
    expect(await passwordMatches("u1", "guess")).toBe(false);
    expect(h.outcome).toEqual([]);
  });

  it("refuses before checking anything once the window is full", async () => {
    h.locked = true;
    await expect(passwordMatches("u1", "right-password")).rejects.toThrow(/Too many tries/);
    expect(h.outcome).toEqual([]);
  });
});

describe("payout change codes", () => {
  it("emails a 6-digit code and stores only its hash", async () => {
    await sendStepUpCode("u1", "amina@example.com");
    expect(h.sent[0]).toMatch(/^\d{6}$/);
    expect(JSON.stringify(h.row)).not.toContain(h.sent[0]);
  });

  it("a right code works once", async () => {
    await sendStepUpCode("u1", "amina@example.com");
    const code = h.sent[0]!;
    expect(await codeMatches("u1", code)).toBe(true);
    expect(await codeMatches("u1", code)).toBe(false);
  });

  it("stops after 5 wrong tries, even for the right code", async () => {
    await sendStepUpCode("u1", "amina@example.com");
    const code = h.sent[0]!;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect(await codeMatches("u1", wrong)).toBe(false);
    expect(await codeMatches("u1", code)).toBe(false);
  });

  it("refuses an expired code", async () => {
    await sendStepUpCode("u1", "amina@example.com");
    h.row!.expires_at = new Date(Date.now() - 1000).toISOString();
    expect(await codeMatches("u1", h.sent[0]!)).toBe(false);
  });

  it("sends at most one code a minute", async () => {
    await sendStepUpCode("u1", "amina@example.com");
    await expect(sendStepUpCode("u1", "amina@example.com")).rejects.toThrow(/Wait a minute/);
  });

  it("refuses a change with no proof", async () => {
    await expect(requireStepUp("u1", {})).rejects.toBeInstanceOf(StepUpRequired);
  });
});
