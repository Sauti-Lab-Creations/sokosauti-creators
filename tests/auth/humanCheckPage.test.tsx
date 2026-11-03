import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /auth with the human check off (today) and on: what reaches every guarded Supabase Auth call
// from the page (unifiedSignIn, signUp, resetPasswordForEmail), what never waits for a token
// (Google, setSession, verifyOtp), and the markup. The forms' handlers are taken from the page
// as props and called directly; the page's services are stubbed.

const h = vi.hoisted(() => ({
  key: "",
  state: {} as Record<string, unknown>,
  props: {} as Record<string, Record<string, unknown>>,
  capture: false,
}));

vi.mock("@/lib/auth/humanCheck", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/humanCheck")>();
  return {
    ...actual,
    get TURNSTILE_SITE_KEY() {
      return h.key;
    },
  };
});
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ to, children, ...rest }: { to: string; children?: unknown }) =>
      createElement("a", { href: to, ...rest }, children as never),
    useNavigate: () => () => undefined,
    useLocation: () => ({ pathname: "/auth", state: h.state }),
  };
});
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

const sb = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
  signUp: vi.fn(),
  setSession: vi.fn(),
  verifyOtp: vi.fn(),
  signInWithOAuth: vi.fn(),
  unifiedSignIn: vi.fn(),
  checkHandleAvailable: vi.fn(),
  recordLegalConsent: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: sb.resetPasswordForEmail,
      signUp: sb.signUp,
      setSession: sb.setSession,
      verifyOtp: sb.verifyOtp,
    },
  },
}));
vi.mock("@/integrations/lovable/index", () => ({
  lovable: { auth: { signInWithOAuth: sb.signInWithOAuth } },
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: null, loading: false }) }));
vi.mock("@/lib/auth.functions", () => ({ recordLegalConsent: sb.recordLegalConsent }));
vi.mock("@/lib/posts.functions", () => ({ checkHandleAvailable: sb.checkHandleAvailable }));
vi.mock("@/lib/brand-auth.functions", () => ({ unifiedSignIn: sb.unifiedSignIn }));
// The widget draws a marker with the props it got (its effect never runs in a server render).
vi.mock("../../src/components/auth/TurnstileWidget", () => ({
  TurnstileWidget: (p: Record<string, unknown>) =>
    createElement("div", {
      "data-widget": p.action,
      "data-sitekey": p.siteKey,
      "data-theme": p.theme,
      "data-appearance": p.appearance,
    }),
}));

/** With `h.capture`, each form renders nothing and hands its props to the test. */
function capturing(name: string, exportName: string) {
  return async (importOriginal: () => Promise<Record<string, unknown>>) => {
    const actual = await importOriginal();
    const Real = actual[exportName] as (p: Record<string, unknown>) => unknown;
    return {
      ...actual,
      [exportName]: (p: Record<string, unknown>) => {
        if (!h.capture) return Real(p);
        h.props[name] = p;
        return null;
      },
    };
  };
}
vi.mock("../../src/components/auth/SignInForm", capturing("signin", "SignInForm"));
vi.mock("../../src/components/auth/ForgotForm", capturing("forgot", "ForgotForm"));
vi.mock("../../src/components/auth/SignUpAccount", capturing("account", "SignUpAccount"));

const { AuthPage } = await import("../../src/components/auth/AuthPage");
const { UserFacingError } = await import("../../src/lib/userFacingError");

const STEP2 = { name: "Ian Kamau", handle: "ian_creates", email: "ian@example.com" };
const ORIGIN = "https://creators.example";

function render(search: Record<string, unknown>, preset?: Record<string, unknown>) {
  return renderToStaticMarkup(
    createElement(AuthPage, { signupOnWeb: false, search, preset } as never),
  );
}

/** Renders the page and returns one form's props (its handlers close over the page's state). */
function formProps(name: "signin" | "forgot" | "account") {
  h.capture = true;
  h.props = {};
  if (name === "signin") render({ mode: "signin" });
  if (name === "forgot") {
    h.state = { authForgot: true };
    render({ mode: "signin" });
    h.state = {};
  }
  if (name === "account") render({ step: "account" }, STEP2);
  h.capture = false;
  const props = h.props[name];
  if (!props) throw new Error(`${name} was not rendered`);
  // The handlers run in the browser after the render.
  vi.stubGlobal("window", { location: { origin: ORIGIN, assign: vi.fn() } });
  return props as Record<string, (...a: unknown[]) => Promise<unknown>>;
}

const captchaRefusal = Object.assign(new Error("captcha protection: request disallowed"), {
  name: "AuthApiError",
  status: 400,
  code: "captcha_failed",
});

beforeEach(() => {
  h.key = "";
  for (const fn of Object.values(sb)) fn.mockReset();
  sb.unifiedSignIn.mockResolvedValue({ kind: "creator", access_token: "a", refresh_token: "r" });
  sb.setSession.mockResolvedValue({ error: null });
  sb.verifyOtp.mockResolvedValue({ error: null });
  sb.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  sb.signUp.mockResolvedValue({ data: { session: null }, error: null });
  sb.checkHandleAvailable.mockResolvedValue({ available: true });
  sb.signInWithOAuth.mockResolvedValue({ error: null });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("with the check off (today), every call is exactly as before", () => {
  it("sign-in sends the identifier and password only", async () => {
    const { onSubmit } = formProps("signin");
    await expect(onSubmit!("@iam_ian", "secret-pw")).resolves.toBeNull();
    expect(sb.unifiedSignIn).toHaveBeenCalledTimes(1);
    const arg = sb.unifiedSignIn.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(arg).toEqual({ data: { identifier: "iam_ian", password: "secret-pw" } });
    expect(Object.keys(arg.data)).toEqual(["identifier", "password"]);
    expect(sb.setSession).toHaveBeenCalledWith({ access_token: "a", refresh_token: "r" });
  });

  it("forgot sends the address with its redirect only", async () => {
    const { onSend } = formProps("forgot");
    await onSend!("ian@example.com");
    expect(sb.resetPasswordForEmail).toHaveBeenCalledWith("ian@example.com", {
      redirectTo: `${ORIGIN}/reset-password`,
    });
    expect(Object.keys(sb.resetPasswordForEmail.mock.calls[0]![1] as object)).toEqual([
      "redirectTo",
    ]);
  });

  it("sign-up sends today's options only", async () => {
    const { onCreate } = formProps("account");
    await expect(onCreate!()).resolves.toBeNull();
    expect(sb.signUp).toHaveBeenCalledWith({
      email: "ian@example.com",
      password: "",
      options: {
        emailRedirectTo: ORIGIN,
        data: { display_name: "Ian Kamau", handle: "ian_creates" },
      },
    });
  });

  it("draws no widget and says nothing about a check on any screen", () => {
    const screens = [
      render({ mode: "signin" }),
      render({}),
      render({ step: "account" }, STEP2),
      render({}, { sheet: true }),
    ];
    h.state = { authForgot: true };
    screens.push(render({ mode: "signin" }));
    h.state = {};
    for (const html of screens) {
      expect(html).not.toMatch(/data-human-check|data-widget|data-sitekey/);
      expect(html).not.toMatch(/security check|confirm you&#x27;re human|Checking…/);
    }
  });
});

describe("with the check on, a token reaches every guarded call", () => {
  beforeEach(() => {
    h.key = "1x00000000000000000000AA";
  });

  it("sign-in (email, @handle or a brand's username) carries it to unifiedSignIn", async () => {
    const { onSubmit } = formProps("signin");
    for (const [typed, id] of [
      ["ian@example.com", "ian@example.com"],
      ["@iam_ian", "iam_ian"],
      ["nairobithreads", "nairobithreads"],
    ]) {
      sb.unifiedSignIn.mockClear();
      await onSubmit!(typed, "secret-pw", `tok-${id}`);
      expect(sb.unifiedSignIn).toHaveBeenCalledWith({
        data: { identifier: id, password: "secret-pw", captchaToken: `tok-${id}` },
      });
    }
  });

  it("the brand path's verifyOtp and the creator path's setSession never carry it", async () => {
    const { onSubmit } = formProps("signin");
    await onSubmit!("iam_ian", "pw", "tok-1");
    expect(sb.setSession).toHaveBeenCalledWith({ access_token: "a", refresh_token: "r" });
    sb.unifiedSignIn.mockResolvedValueOnce({ kind: "brand", token_hash: "th" });
    await onSubmit!("nairobithreads", "pw", "tok-2");
    expect(sb.verifyOtp).toHaveBeenCalledWith({ type: "magiclink", token_hash: "th" });
  });

  it("forgot carries it as options.captchaToken", async () => {
    const { onSend } = formProps("forgot");
    await onSend!("ian@example.com", "tok-1");
    expect(sb.resetPasswordForEmail).toHaveBeenCalledWith("ian@example.com", {
      redirectTo: `${ORIGIN}/reset-password`,
      captchaToken: "tok-1",
    });
  });

  it("sign-up carries it as options.captchaToken", async () => {
    const { onCreate } = formProps("account");
    await onCreate!("tok-1");
    expect(sb.signUp).toHaveBeenCalledWith({
      email: "ian@example.com",
      password: "",
      options: {
        emailRedirectTo: ORIGIN,
        data: { display_name: "Ian Kamau", handle: "ian_creates" },
        captchaToken: "tok-1",
      },
    });
  });

  it("Google starts without a token", async () => {
    const { onGoogle } = formProps("signin");
    expect(onGoogle!.length).toBe(0);
    await expect(onGoogle!()).resolves.toBe(true);
    expect(sb.signInWithOAuth).toHaveBeenCalledWith("google", { redirect_uri: ORIGIN });
  });

  it("draws the widget in sign-in, sign-up step 2 and forgot, right before the button", () => {
    const signin = render({ mode: "signin" });
    const account = render({ step: "account" }, STEP2);
    h.state = { authForgot: true };
    const forgot = render({ mode: "signin" });
    h.state = {};
    for (const [html, action] of [
      [signin, "login"],
      [account, "signup"],
      [forgot, "reset"],
    ] as const) {
      expect(html).toContain(
        `data-widget="${action}" data-sitekey="1x00000000000000000000AA" data-theme="dark" data-appearance="interaction-only"`,
      );
      // The slot (an empty note and the widget) is the element right before the orange button.
      expect(html).toMatch(
        /<div class="[^"]*" data-human-check=""[^>]*><p role="status"[^>]*><\/p><div data-widget="[a-z]+"[^>]*><\/div><\/div><button type="submit"/,
      );
    }
    // Step 2's slot is sign-up markup like the rest of the step.
    expect(account).toMatch(/data-human-check="" data-web-only=""/);
    // Sign-up step 1 and the Google sheet call no guarded endpoint: no widget there.
    expect(render({})).not.toContain("data-human-check");
    expect(render({}, { sheet: true })).not.toContain("data-human-check");
  });

  it("the slot is the only thing the switch adds to the markup", () => {
    const screens: Array<() => string> = [
      () => render({ mode: "signin" }),
      () => render({ step: "account" }, STEP2),
      () => {
        h.state = { authForgot: true };
        const html = render({ mode: "signin" });
        h.state = {};
        return html;
      },
    ];
    for (const screen of screens) {
      h.key = "";
      const off = screen();
      h.key = "1x00000000000000000000AA";
      const on = screen();
      const slot =
        /<div class="[^"]*" data-human-check=""[^>]*><p[^>]*><\/p><div[^>]*><\/div><\/div>/;
      expect(on).toMatch(slot);
      expect(on.replace(slot, "")).toBe(off);
    }
  });
});

describe("a refused check is a plain sentence, never 'wrong password' or 'sent'", () => {
  it("sign-in: unifiedSignIn's human_check", async () => {
    const { onSubmit } = formProps("signin");
    sb.unifiedSignIn.mockRejectedValueOnce(
      new UserFacingError("Check that you're human, then try again.", "human_check"),
    );
    await expect(onSubmit!("iam_ian", "pw", "tok-1")).resolves.toBe("human");
  });

  it("forgot: no 'Check your email' when nothing was sent", async () => {
    const { onSend } = formProps("forgot");
    sb.resetPasswordForEmail.mockResolvedValueOnce({ data: null, error: captchaRefusal });
    await expect(onSend!("ian@example.com", "tok-1")).resolves.toBe("human");
    // Any other refusal still reads as sent (the same answer for every address).
    sb.resetPasswordForEmail.mockResolvedValueOnce({
      data: null,
      error: { status: 400, code: "validation_failed", message: "x" },
    });
    await expect(onSend!("ian@example.com", "tok-2")).resolves.toBeNull();
  });

  it("sign-up: its own banner, not the generic failure", async () => {
    const { onCreate } = formProps("account");
    sb.signUp.mockResolvedValueOnce({ data: { session: null }, error: captchaRefusal });
    await expect(onCreate!("tok-1")).resolves.toBe("human");
  });
});
