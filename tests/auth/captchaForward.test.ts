import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInProblem } from "../../src/components/auth/authErrors";

// unifiedSignIn's creator path calls Supabase Auth's password grant from the server. Once the
// owner turns Supabase's CAPTCHA on, that call needs the person's human-check token, and the token
// works once: so the server forwards the browser's token untouched (never checks or spends it
// itself), and a refusal is its own answer, never "wrong password" or a failed guess. With no
// token (the check off) the request is byte for byte today's. Real supabase-js, with fetch stubbed.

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
// No creator has a handle here, so a name goes to SokoSauti's brand check (an email never looks one up).
vi.mock("@/integrations/supabase/client.server", () => {
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "ilike", "eq"]) chain[op] = () => chain;
  chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
  return { supabaseAdmin: { from: () => chain } };
});
const relayed = vi.hoisted(() => [] as Array<{ path: string; body: unknown }>);
vi.mock("@/lib/sokosauti-sync.server", () => ({
  signedSokoSautiPost: async (path: string, body: unknown) => {
    relayed.push({ path, body });
    return new Response(null, { status: 401 });
  },
  brandInternalEmail: async () => "brand@example.invalid",
}));
// security-week1's attempt limit (src/lib/auth/signInThrottle.server.ts, not on this branch yet) lets
// every attempt through here, as in tests/auth/brandSignInOutage.test.ts, and records what each
// attempt ended as. Nothing imports it before that merge (`started` stays 0); after it, a refused
// check must never be left counted as a failed guess, and a wrong password still must be.
const throttle = vi.hoisted(() => ({ started: 0, succeeded: 0, forgotten: 0 }));
vi.mock("@/lib/auth/signInThrottle.server", () => ({
  TOO_MANY_TRIES: "Too many tries. Wait 15 minutes and try again.",
  startSignInAttempt: async () => {
    throttle.started += 1;
    return {
      locked: false,
      succeeded: async () => void (throttle.succeeded += 1),
      forget: async () => void (throttle.forgotten += 1),
    };
  },
}));

const { unifiedSignIn } = await import("../../src/lib/brand-auth.functions");
const signIn = (data: unknown) =>
  (unifiedSignIn as unknown as (a: { data: unknown }) => Promise<unknown>)({ data });

const URL_ = "https://project.example.co";
type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };
let calls: Call[] = [];
let answer: () => Response;

const session = () =>
  new Response(
    JSON.stringify({
      access_token: "access-1",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: "refresh-1",
      user: { id: "u-1", aud: "authenticated", app_metadata: {}, user_metadata: {} },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

const refusal = (reason: string) =>
  new Response(
    JSON.stringify({
      code: "captcha_failed",
      message: `captcha protection: request disallowed (${reason})`,
    }),
    {
      status: 400,
      headers: {
        "content-type": "application/json",
        "x-supabase-api-version": "2024-01-01",
        "x-sb-error-code": "captcha_failed",
      },
    },
  );

beforeEach(() => {
  calls = [];
  relayed.length = 0;
  Object.assign(throttle, { started: 0, succeeded: 0, forgotten: 0 });
  answer = session;
  vi.stubEnv("SUPABASE_URL", URL_);
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        headers,
      });
      return answer();
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("unifiedSignIn forwards the human-check token to Supabase Auth", () => {
  it("puts the browser's token, untouched, on the one password-grant request", async () => {
    const result = await signIn({
      identifier: "ian@example.com",
      password: "secret-pw",
      captchaToken: "tok-1",
    });
    expect(result).toEqual({
      kind: "creator",
      access_token: "access-1",
      refresh_token: "refresh-1",
    });
    // One request, to the password grant: no siteverify of our own, so the token isn't spent here.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${URL_}/auth/v1/token?grant_type=password`);
    expect(calls[0]!.body).toEqual({
      email: "ian@example.com",
      password: "secret-pw",
      gotrue_meta_security: { captcha_token: "tok-1" },
    });
    // Sent with the publishable key: nothing bypasses Supabase's own check.
    expect(calls[0]!.headers["authorization"]).toBe("Bearer sb_publishable_test");
  });

  it("with no token (the check off) sends exactly today's request", async () => {
    await signIn({ identifier: "ian@example.com", password: "secret-pw" });
    // Today's call, made the way origin/main makes it.
    const today = createClient(URL_, "sb_publishable_test", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await today.auth.signInWithPassword({ email: "ian@example.com", password: "secret-pw" });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(calls[1]!.url);
    expect(JSON.stringify(calls[0]!.body)).toBe(JSON.stringify(calls[1]!.body));
  });

  it("a refused check is its own answer: not 'wrong password', and logged", async () => {
    for (const reason of [
      "no captcha_token found",
      "timeout-or-duplicate",
      "invalid-input-response",
    ]) {
      answer = () => refusal(reason);
      let error: { message: string; code?: string } | null = null;
      try {
        await signIn({ identifier: "ian@example.com", password: "pw", captchaToken: "tok-x" });
      } catch (e) {
        error = e as { message: string; code?: string };
      }
      expect(error?.code).toBe("human_check");
      expect(error?.message).toBe("Check that you're human, then try again.");
      expect(signInProblem(error)).toBe("human");
    }
    // With the attempt limit merged: every refused check is forgotten, never a failed guess.
    if (throttle.started > 0) {
      expect(throttle).toEqual({ started: 3, succeeded: 0, forgotten: 3 });
    }
    expect(console.error).toHaveBeenCalledWith(
      "[unifiedSignIn creator auth] human check refused",
      expect.stringContaining("captcha protection"),
    );
  });

  it("a wrong password is still the same answer as before", async () => {
    answer = () =>
      new Response(
        JSON.stringify({ code: "invalid_credentials", message: "Invalid login credentials" }),
        {
          status: 400,
          headers: { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" },
        },
      );
    await expect(
      signIn({ identifier: "ian@example.com", password: "nope", captchaToken: "tok-1" }),
    ).rejects.toMatchObject({ code: "credentials", message: "Incorrect username or password" });
    // With the attempt limit merged: a wrong password stays a counted failure.
    if (throttle.started > 0) {
      expect(throttle).toEqual({ started: 1, succeeded: 0, forgotten: 0 });
    }
  });

  it("the brand path relays no token and spends none: SokoSauti answers for its own setting", async () => {
    await expect(
      signIn({ identifier: "acme_brand", password: "pw", captchaToken: "tok-1" }),
    ).rejects.toMatchObject({ code: "credentials" });
    // The signed body is today's: the token never leaves this app.
    expect(relayed).toEqual([
      {
        path: "/api/public/creators/brand-auth",
        body: { username: "acme_brand", password: "pw", client_ip: "" },
      },
    ]);
    // Nothing went to this app's Supabase Auth (no password grant, no check of our own).
    expect(calls).toHaveLength(0);
  });

  it("refuses a token longer than any real one before any request", async () => {
    // The input validator runs before the handler (a ZodError, replaced by the boundary).
    const attempt = (captchaToken: string) =>
      Promise.resolve().then(() =>
        signIn({ identifier: "ian@example.com", password: "pw", captchaToken }),
      );
    await expect(attempt("x".repeat(2049))).rejects.toMatchObject({ name: "ZodError" });
    await expect(attempt("")).rejects.toMatchObject({ name: "ZodError" });
    await expect(attempt("x".repeat(2048))).resolves.toMatchObject({ kind: "creator" });
    // Only the 2,048-character token reached Supabase.
    expect(calls).toHaveLength(1);
  });
});
