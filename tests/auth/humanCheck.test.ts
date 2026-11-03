import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HUMAN_CHECK_TIMEOUT_MS,
  HumanCheck,
  HumanCheckError,
  TOKEN_MAX_AGE_MS,
  sendWithToken,
  type TokenSource,
} from "../../src/components/auth/useHumanCheck";
import { humanCheckOn, isCaptchaRefusal, withCaptcha } from "../../src/lib/auth/humanCheck";
import { TURNSTILE_SITE_KEY } from "../../src/components/auth/TurnstileWidget";
import { forgotProblem, signInProblem, signUpProblem } from "../../src/components/auth/authErrors";
import { authCopy } from "../../src/components/auth/copy";

// The human check behind sign-in, sign-up step 2 and forgot password (auth-hardening
// BUILD-NOTES-creators.md). Supabase Auth checks the token itself once its CAPTCHA setting is on;
// until then a token is ignored. These pin:
// - the switch: no site key, no check, and every request exactly as before;
// - with it on: a token on every guarded request, taken once (fresh() after every request,
//   success or failure), never sent twice, and nothing sent without one;
// - a refused check reads as a plain sentence, never "wrong password" and never "sent".

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${path}`, import.meta.url)), "utf8");

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A HumanCheck wired to a fake widget API that records resets. */
function makeCheck() {
  const api = { reset: vi.fn() };
  const check = new HumanCheck(() => api);
  check.onWidget("widget-1");
  return { check, api };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the switch", () => {
  it("is off today: no site key is set (setting one turns the check on; see BUILD-NOTES)", () => {
    expect(TURNSTILE_SITE_KEY).toBe("");
    expect(humanCheckOn(TURNSTILE_SITE_KEY)).toBe(false);
  });

  it("the key lives where SokoSauti keeps its own: one public constant, never an env var", () => {
    const widget = read("components/auth/TurnstileWidget.tsx");
    expect(widget).toMatch(/^export const TURNSTILE_SITE_KEY: string = "[^"]*";$/m);
    // The forms read it through useHumanCheck; nothing else declares a key or reads one from env.
    expect(read("components/auth/useHumanCheck.ts")).toMatch(
      /import \{ TURNSTILE_SITE_KEY, type HumanAction \} from "\.\/TurnstileWidget";/,
    );
    expect(read("lib/auth/humanCheck.ts")).not.toMatch(
      /TURNSTILE_SITE_KEY\s*[:=]|import\.meta\.env/,
    );
    expect(widget).not.toMatch(/import\.meta\.env|process\.env/);
  });

  it("is on for any site key, off for an empty or blank one", () => {
    expect(humanCheckOn("1x00000000000000000000AA")).toBe(true);
    expect(humanCheckOn("")).toBe(false);
    expect(humanCheckOn("  ")).toBe(false);
  });

  it("withCaptcha leaves the options untouched (the same object) when there is no token", () => {
    const options = { redirectTo: "https://creators.example/reset-password" };
    expect(withCaptcha(options, undefined)).toBe(options);
    expect(withCaptcha(options, "")).toBe(options);
    expect(withCaptcha(options, "tok-1")).toEqual({ ...options, captchaToken: "tok-1" });
    // A new object: the caller's options are never changed.
    expect(options).not.toHaveProperty("captchaToken");
  });
});

describe("HumanCheck", () => {
  it("never resolves without a token, and resolves when the widget gives one", async () => {
    const { check } = makeCheck();
    let got: string | null = null;
    void check.awaitToken().then((t) => (got = t));
    await flush();
    expect(got).toBeNull();
    check.onToken("tok-1");
    await flush();
    expect(got).toBe("tok-1");
    await expect(check.awaitToken()).resolves.toBe("tok-1");
  });

  it("fresh() drops the token and resets the widget", () => {
    const { check, api } = makeCheck();
    check.onToken("tok-1");
    check.fresh();
    expect(check.token).toBeNull();
    expect(api.reset).toHaveBeenCalledWith("widget-1");
    expect(check.status).toBe("running");
  });

  it("an expired token is dropped, and the next one is waited for", async () => {
    const { check } = makeCheck();
    check.onToken("tok-1");
    check.onExpired();
    let got: string | null = null;
    void check.awaitToken().then((t) => (got = t));
    check.onToken("tok-2");
    await flush();
    expect(got).toBe("tok-2");
  });

  it("gives up after 20 s of waiting, with the clock paused while the tap box shows", async () => {
    vi.useFakeTimers();
    const { check } = makeCheck();
    const result = check.awaitToken().then(
      () => "token",
      (e: HumanCheckError) => e.reason,
    );
    vi.advanceTimersByTime(HUMAN_CHECK_TIMEOUT_MS - 1_000);
    check.onBeforeInteractive();
    vi.advanceTimersByTime(60_000);
    check.onAfterInteractive();
    vi.advanceTimersByTime(999);
    check.onToken("tok-late");
    await expect(result).resolves.toBe("token");

    check.fresh();
    const slow = check.awaitToken().then(
      () => "token",
      (e: HumanCheckError) => e.reason,
    );
    vi.advanceTimersByTime(HUMAN_CHECK_TIMEOUT_MS);
    await expect(slow).resolves.toBe("timeout");
  });

  it("error, blocked and unsupported reject at once; retry() starts over", async () => {
    for (const [fail, reason] of [
      ["onError", "error"],
      ["onLoadError", "blocked"],
      ["onUnsupported", "unsupported"],
    ] as const) {
      const { check, api } = makeCheck();
      check[fail]();
      await expect(check.awaitToken()).rejects.toMatchObject({ reason });
      check.retry();
      expect(api.reset).toHaveBeenCalledWith("widget-1");
      expect(check.status).toBe("running");
    }
    // No widget to reset (the script never loaded): the widget is mounted again.
    const lone = new HumanCheck(() => undefined);
    lone.onLoadError();
    lone.retry();
    expect(lone.getSnapshot().generation).toBe(1);
  });

  it("dispose() lets a waiting press go (the form went away)", async () => {
    const { check } = makeCheck();
    const waiting = check.awaitToken();
    check.dispose();
    await expect(waiting).rejects.toMatchObject({ reason: "aborted" });
  });

  it("never hands out a token near the end of its 300 s life: it asks for a new one", async () => {
    // On the creator path the token goes browser → Worker → Supabase Auth → siteverify; one sent in
    // its last seconds would arrive expired. SokoSauti's check drops it at the same age.
    let now = 1_000_000;
    const api = { reset: vi.fn() };
    const check = new HumanCheck(
      () => api,
      HUMAN_CHECK_TIMEOUT_MS,
      () => now,
    );
    check.onWidget("widget-1");
    check.onToken("tok-old");
    now += TOKEN_MAX_AGE_MS; // exactly the limit: still fine
    await expect(check.awaitToken()).resolves.toBe("tok-old");
    expect(api.reset).not.toHaveBeenCalled();
    now += 1;
    let got: string | null = null;
    void check.awaitToken().then((t) => (got = t));
    await flush();
    expect(got).toBeNull();
    expect(check.token).toBeNull();
    expect(api.reset).toHaveBeenCalledWith("widget-1");
    check.onToken("tok-new");
    await flush();
    expect(got).toBe("tok-new");
    expect(TOKEN_MAX_AGE_MS).toBe(270_000);
  });
});

describe("sendWithToken: one press, one token", () => {
  it("with the check off sends at once with no token, waits for nothing and resets nothing", async () => {
    const send = vi.fn(async (token: string | undefined) => ({ token }));
    const onWaiting = vi.fn();
    const sent = await sendWithToken(null, send, onWaiting);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(undefined);
    expect(sent).toEqual({ sent: true, value: { token: undefined } });
    expect(onWaiting).not.toHaveBeenCalled();
  });

  it("sends the held token, then asks for a fresh one", async () => {
    const { check, api } = makeCheck();
    check.onToken("tok-1");
    const order: string[] = [];
    const onWaiting = vi.fn();
    const sent = await sendWithToken(
      { awaitToken: () => check.awaitToken(), fresh: () => (order.push("fresh"), check.fresh()) },
      async (token) => {
        order.push(`send:${token}`);
        return "ok";
      },
      onWaiting,
    );
    expect(sent).toEqual({ sent: true, value: "ok" });
    expect(order).toEqual(["send:tok-1", "fresh"]);
    expect(api.reset).toHaveBeenCalledTimes(1);
    // A held token never shows "Checking…".
    expect(onWaiting).not.toHaveBeenCalled();
  });

  it("asks for a fresh token after a failed request too, and passes the failure on", async () => {
    const { check, api } = makeCheck();
    check.onToken("tok-1");
    await expect(
      sendWithToken(check, async () => {
        throw new Error("request failed");
      }),
    ).rejects.toThrow("request failed");
    expect(api.reset).toHaveBeenCalledTimes(1);
    expect(check.token).toBeNull();
  });

  it("never sends a token twice: the next press waits for the widget's next token", async () => {
    const { check } = makeCheck();
    const seen: Array<string | undefined> = [];
    const send = async (token: string | undefined) => {
      seen.push(token);
      return null;
    };
    check.onToken("tok-1");
    await sendWithToken(check, send);
    // The second press waits ("Checking…") until the reset widget gives a new token.
    const onWaiting = vi.fn();
    const second = sendWithToken(check, send, onWaiting);
    await flush();
    expect(seen).toEqual(["tok-1"]);
    expect(onWaiting).toHaveBeenCalledWith(true);
    check.onToken("tok-2");
    await second;
    expect(seen).toEqual(["tok-1", "tok-2"]);
    expect(onWaiting).toHaveBeenLastCalledWith(false);
  });

  it("sends nothing when the check can't give a token, and says why", async () => {
    vi.useFakeTimers();
    const { check } = makeCheck();
    const send = vi.fn(async () => "ok");
    const pending = sendWithToken(check, send);
    vi.advanceTimersByTime(HUMAN_CHECK_TIMEOUT_MS);
    await expect(pending).resolves.toEqual({ sent: false, failure: "timeout" });
    expect(send).not.toHaveBeenCalled();

    check.onLoadError();
    await expect(sendWithToken(check, send)).resolves.toEqual({
      sent: false,
      failure: "blocked",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("a press whose form went away sends nothing and shows nothing", async () => {
    const { check } = makeCheck();
    const send = vi.fn(async () => "ok");
    const pending = sendWithToken(check, send);
    check.dispose();
    await expect(pending).resolves.toEqual({ sent: false, failure: null });
    expect(send).not.toHaveBeenCalled();
  });

  it("a source that fails like a widget error is reported as `error`", async () => {
    const source: TokenSource = {
      awaitToken: () => Promise.reject(new Error("unexpected")),
      fresh: vi.fn(),
    };
    await expect(sendWithToken(source, async () => "ok")).resolves.toEqual({
      sent: false,
      failure: "error",
    });
    expect(source.fresh).not.toHaveBeenCalled();
  });
});

describe("a refused check reads as a plain sentence", () => {
  const refusal = {
    name: "AuthApiError",
    status: 400,
    code: "captcha_failed",
    message: "captcha protection: request disallowed (timeout-or-duplicate)",
  };

  it("is recognised by its code, never its words", () => {
    expect(isCaptchaRefusal(refusal)).toBe(true);
    expect(isCaptchaRefusal({ ...refusal, code: "invalid_credentials" })).toBe(false);
    expect(isCaptchaRefusal({ message: refusal.message })).toBe(false);
    expect(isCaptchaRefusal(null)).toBe(false);
  });

  it("sign-in: unifiedSignIn's human_check is 'human', never 'wrong password'", () => {
    expect(signInProblem({ name: "UserFacingError", code: "human_check", message: "x" })).toBe(
      "human",
    );
    expect(signInProblem(refusal)).toBe("human");
  });

  it("sign-up: a refused check is 'human', not a generic failure", () => {
    expect(signUpProblem(refusal)).toBe("human");
  });

  it("forgot: a refused check is 'human', never the neutral 'sent'", () => {
    expect(forgotProblem(refusal)).toBe("human");
    // Unchanged: a 400 of any other kind still reads as sent (no account enumeration).
    expect(forgotProblem({ status: 400, code: "validation_failed", message: "x" })).toBeNull();
  });

  it("names no supplier, setting or status in what a person reads", () => {
    const keys = Object.keys(authCopy.en).filter((k) => /^(check\.|err\.human)/.test(k));
    expect(keys.length).toBe(12);
    for (const key of keys) {
      const line = authCopy.en[key as keyof typeof authCopy.en];
      expect(line, key).not.toMatch(/Cloudflare|Turnstile|Supabase|captcha|CAPTCHA|\d{3}/);
    }
    expect(authCopy.en["err.human.title"]).toBe("Check that you're human, then try again.");
  });
});

describe("where the token is taken (source pins)", () => {
  it("each form takes its token through sendWithToken and hands it to the page", () => {
    const forms: Array<[string, string, RegExp]> = [
      ["SignInForm.tsx", "login", /\(token\) => onSubmit\(identifier, password, token\)/],
      ["SignUpAccount.tsx", "signup", /\(token\) => onCreate\(token\)/],
      ["ForgotForm.tsx", "reset", /\(token\) => onSend\(mail, token\)/],
    ];
    for (const [file, action, call] of forms) {
      const src = read(`components/auth/${file}`);
      expect(src, file).toContain(`useHumanCheck("${action}")`);
      expect(src, file).toMatch(/sendWithToken\(\s*human\.source,/);
      expect(src, file).toMatch(call);
      // The slot sits right before the one orange button.
      expect(src, file).toMatch(/<HumanCheckSlot human=\{human\}[^>]*\/>\s*<MainButton/);
    }
  });

  it("Google never waits for the check", () => {
    const signIn = read("components/auth/SignInForm.tsx");
    const google = signIn.slice(signIn.indexOf("const google = async"));
    expect(google.slice(0, google.indexOf("\n  };"))).not.toMatch(/human|sendWithToken|token/);
    for (const file of ["SignUpProfile.tsx", "GoogleAgreementSheet.tsx"]) {
      expect(read(`components/auth/${file}`), file).not.toMatch(/useHumanCheck|captcha/i);
    }
    const page = read("components/auth/AuthPage.tsx");
    const start = page.slice(page.indexOf("const startGoogle = async"));
    expect(start.slice(0, start.indexOf("\n  };"))).not.toMatch(/captcha/i);
  });

  it("this app never verifies a token itself (no secret, no siteverify call)", () => {
    for (const file of [
      "lib/brand-auth.functions.ts",
      "lib/auth/humanCheck.ts",
      "components/auth/useHumanCheck.ts",
      "components/auth/TurnstileWidget.tsx",
    ]) {
      const src = read(file);
      expect(src, file).not.toMatch(/siteverify|TURNSTILE_SECRET/);
    }
  });
});
