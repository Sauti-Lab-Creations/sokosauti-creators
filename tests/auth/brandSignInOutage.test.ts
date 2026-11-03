import { beforeEach, describe, expect, it, vi } from "vitest";
import { signInProblem } from "../../src/components/auth/authErrors";

// Review R7 (user-safe errors): brand sign-in asks SokoSauti to check the password. When SokoSauti
// is down or publishing (500 "Internal error", 503) or never answers, the password was not judged,
// so the brand must not be told it is wrong. A real refusal (401) still reads exactly like an
// unknown name, and a 429 is still the throttle.

let answer: () => Promise<Response> = () => Promise.resolve(new Response(null, { status: 401 }));
const errors: unknown[][] = [];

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
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => undefined }));
vi.mock("@/integrations/supabase/client.server", () => {
  // No creator has this handle, so the name goes to SokoSauti's brand check.
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "ilike", "eq"]) chain[op] = () => chain;
  chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
  return { supabaseAdmin: { from: () => chain } };
});
// The sign-in throttle (tests/auth/signInThrottle.test.ts) lets every attempt through here.
vi.mock("@/lib/auth/signInThrottle.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/auth/signInThrottle.server")>()),
  startSignInAttempt: async () => ({
    locked: false,
    succeeded: async () => {},
    forget: async () => {},
  }),
}));
vi.mock("@/lib/sokosauti-sync.server", () => ({
  signedSokoSautiPost: () => answer(),
  brandInternalEmail: async () => "brand@example.invalid",
}));

const { unifiedSignIn } = await import("../../src/lib/brand-auth.functions");
const signIn = () =>
  (unifiedSignIn as unknown as (a: { data: unknown }) => Promise<unknown>)({
    data: { identifier: "acme_brand", password: "not-checked" },
  });

async function refusal(): Promise<{ message: string; code?: string }> {
  try {
    await signIn();
  } catch (e) {
    return e as { message: string; code?: string };
  }
  throw new Error("sign-in did not fail");
}

beforeEach(() => {
  errors.length = 0;
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args);
  });
});

describe("brand sign-in when SokoSauti can't judge the password", () => {
  for (const status of [500, 502, 503]) {
    it(`a ${status} reads as our outage, not a wrong password`, async () => {
      answer = () =>
        Promise.resolve(new Response(JSON.stringify({ error: "Internal error" }), { status }));
      const e = await refusal();
      expect(e.code).toBe("unavailable");
      expect(e.message).toBe("Sign-in is temporarily unavailable. Try again in a few minutes.");
      expect(signInProblem(e)).toBe("internal");
      // The status goes to the log only.
      expect(errors.some((a) => a.includes(status))).toBe(true);
    });
  }

  it("no answer at all (the request to SokoSauti failed) reads as our outage", async () => {
    answer = () => Promise.reject(new TypeError("fetch failed"));
    const e = await refusal();
    expect(e.code).toBe("unavailable");
    expect(signInProblem(e)).toBe("internal");
    expect(e.message).not.toMatch(/fetch failed/);
  });
});

describe("brand sign-in refusals that are about the password", () => {
  it("a 401 is the same wrong-password key as an unknown name", async () => {
    answer = () =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: false, error: "Invalid brand username or password" }), {
          status: 401,
        }),
      );
    const e = await refusal();
    expect(e.code).toBe("credentials");
    expect(signInProblem(e)).toBe("creds");
  });

  it("a 400 (a name SokoSauti won't take) is still the wrong-password key", async () => {
    answer = () =>
      Promise.resolve(new Response(JSON.stringify({ error: "Invalid input" }), { status: 400 }));
    const e = await refusal();
    expect(e.code).toBe("credentials");
    expect(signInProblem(e)).toBe("creds");
  });

  it("a 429 is the throttle, in the same words as this app's own", async () => {
    answer = () => Promise.resolve(new Response(null, { status: 429 }));
    const e = await refusal();
    expect(e.code).toBe("rate_limited");
    expect(e.message).toBe("Too many tries. Wait 15 minutes and try again.");
    expect(signInProblem(e)).toBe("rate");
  });
});
