import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route as AuthRoute } from "../../src/routes/auth";
import { Route as TermsRoute } from "../../src/routes/terms";
import { Route as PrivacyRoute } from "../../src/routes/privacy";
import { Route as RootRoute } from "../../src/routes/__root";
import { appModeScript } from "../../src/lib/appMode";

// The sign-in page in both modes, the legal pages' links and the root's
// pre-paint script. Rendered to a string; the page's services are stubbed.

const h = vi.hoisted(() => ({
  appMode: false,
  search: {} as { mode?: "signin" | "signup" },
}));

vi.mock("@/lib/appMode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/appMode")>();
  return { ...actual, useAppMode: () => h.appMode };
});
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ to, hash, children, ...rest }: { to: string; hash?: string; children?: unknown }) =>
      createElement("a", { href: `${to}${hash ? `#${hash}` : ""}`, ...rest }, children as never),
    useNavigate: () => () => undefined,
  };
});
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: vi.fn(),
      signUp: vi.fn(),
      setSession: vi.fn(),
      verifyOtp: vi.fn(),
    },
  },
}));
vi.mock("@/integrations/lovable/index", () => ({
  lovable: { auth: { signInWithOAuth: vi.fn() } },
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: null, loading: false }) }));
vi.mock("@/lib/auth.functions", () => ({ recordLegalConsent: vi.fn() }));
vi.mock("@/lib/posts.functions", () => ({ checkHandleAvailable: vi.fn() }));
vi.mock("@/lib/brand-auth.functions", () => ({ unifiedSignIn: vi.fn() }));
vi.mock("sonner", () => ({
  toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined }),
}));

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

function renderRoute(component: unknown) {
  return renderToStaticMarkup(createElement(component as never));
}

// The page reads ?mode through its route; rendered without a router, the search is stubbed.
vi.spyOn(AuthRoute, "useSearch").mockImplementation((() => h.search) as never);
beforeEach(() => {
  h.search = {};
});

describe("sign-in page (/auth)", () => {
  const AuthPage = AuthRoute.options.component;

  it("validates ?mode: signin and signup are kept, anything else is dropped", () => {
    const validate = AuthRoute.options.validateSearch as (s: Record<string, unknown>) => unknown;
    expect(validate({ mode: "signin" })).toEqual({ mode: "signin" });
    expect(validate({ mode: "signup" })).toEqual({ mode: "signup" });
    expect(validate({ mode: "forgot" })).toEqual({ mode: undefined });
    expect(validate({})).toEqual({ mode: undefined });
  });

  it("on the web opens on sign-in for ?mode=signin, with Forgot password? and the sign-up toggle", () => {
    h.appMode = false;
    h.search = { mode: "signin" };
    const html = renderRoute(AuthPage);
    const page = text(html);
    expect(page).toContain("Welcome back");
    expect(page).toContain("Forgot password?");
    expect(page).toContain("Continue with Google");
    expect(page).toContain("New here?");
    expect(page).not.toContain("Become a creator");
    expect(html).not.toContain('placeholder="Display name"');
  });

  it("on the web keeps sign-up for ?mode=signup", () => {
    h.appMode = false;
    h.search = { mode: "signup" };
    expect(text(renderRoute(AuthPage))).toContain("Become a creator");
  });

  it("in the app opens on sign-in whatever ?mode says", () => {
    h.appMode = true;
    for (const search of [{}, { mode: "signin" as const }, { mode: "signup" as const }]) {
      h.search = search;
      const page = text(renderRoute(AuthPage));
      expect(page).toContain("Welcome back");
      expect(page).not.toContain("Become a creator");
      expect(page).toContain("Create your account");
    }
  });

  it("on the web opens on sign-up, with the sign-up form and the sign-in toggle", () => {
    h.appMode = false;
    const html = renderRoute(AuthPage);
    const page = text(html);
    expect(page).toContain("Become a creator");
    expect(html).toContain('placeholder="Display name"');
    expect(page).toContain("Create account");
    expect(page).toContain("Already a creator?");
    expect(page).toContain("Continue with Google");
    expect(html).not.toContain("intent://");
  });

  it("in the app opens on sign-in only, with sign-up as a button to the web", () => {
    h.appMode = true;
    const html = renderRoute(AuthPage);
    const page = text(html);
    expect(page).toContain("Welcome back");
    expect(page).toContain("Sign in");
    expect(page).toContain("Forgot password?");
    expect(page).toContain("Continue with Google");
    expect(page).toContain("New to SokoSauti Creators?");
    expect(page).toContain("Create your account");
    expect(html).toMatch(/href="intent:\/\/creators\.sokosauti\.com\/auth\?mode=signup/);
  });

  it("in the app shows no in-app sign-up form or toggle", () => {
    h.appMode = true;
    const html = renderRoute(AuthPage);
    const page = text(html);
    expect(page).not.toContain("Become a creator");
    expect(html).not.toContain('placeholder="Display name"');
    expect(page).not.toContain("Create account");
    expect(page).not.toContain("Already a creator?");
    expect(page).not.toContain("I agree to the");
  });
});

describe("legal pages", () => {
  it("terms: the Premium billing link is on the web only", () => {
    h.appMode = false;
    const web = renderRoute(TermsRoute.options.component);
    expect(web).toContain('href="/billing"');
    expect(text(web)).toContain(
      "You can cancel or change your plan on the Premium & Billing page.",
    );

    h.appMode = true;
    const app = renderRoute(TermsRoute.options.component);
    expect(app).not.toContain('href="/billing"');
    expect(text(app)).not.toContain("cancel or change your plan");
    // The legal text itself stays in the app.
    expect(text(app)).toContain("Premium is a paid plan.");
    expect(text(app)).toContain("Payments are processed by Paystack.");
  });

  it("terms: the server's markup marks the billing sentence, so the app hides it before hydration", () => {
    // The server renders the web's markup (useAppMode is false there).
    h.appMode = false;
    const web = renderRoute(TermsRoute.options.component);
    expect(web).toMatch(
      /<span data-web-only="">You can cancel or change your plan on the <a href="\/billing"[^>]*>Premium &amp; Billing<\/a> page\. <\/span>/,
    );
    // Only that sentence is marked: the rest of the legal text shows in the app.
    expect(web.match(/data-web-only/g)).toHaveLength(1);
  });

  it("privacy: updated in October 2026, with the retention periods the deletion page states", () => {
    const t = text(renderRoute(PrivacyRoute.options.component));
    expect(t).toContain("Last updated: October 2026");
    expect(t).not.toContain("June 2026");
    expect(t).toMatch(/Payment and payout records[^.]*for 7 years, as tax and financial/);
    expect(t).toContain("our records of your Premium payments no longer carry your user ID");
    // SokoSauti cannot delete a listing with bookings, so its records stay linked to the listing.
    expect(t).toContain(
      "SokoSauti's records of your collaborations, their payments and your payouts stay linked to your SokoSauti creator listing.",
    );
    expect(t).toMatch(
      /Your SokoSauti creator listing ?, if SokoSauti can't remove it[^.]*\. It is hidden from the creator directory when your paid Premium period ends\./,
    );
    expect(t).toMatch(/Hosting backups:[^.]*for up to 30 days after you delete your account/);
    expect(t).toContain("Opt-out records:");
    expect(t).toContain("the full list of what we keep");
  });

  it("terms and privacy both point to the account deletion page, in both modes", () => {
    for (const appMode of [false, true]) {
      h.appMode = appMode;
      expect(renderRoute(TermsRoute.options.component)).toContain('href="/delete-account"');
      expect(renderRoute(PrivacyRoute.options.component)).toContain('href="/delete-account"');
    }
  });
});

describe("root head (pre-paint app-mode script)", () => {
  it("runs the app-mode script before anything else in the head", () => {
    const head = RootRoute.options.head!({} as never) as {
      scripts: Array<{ children?: string; type?: string }>;
    };
    expect(head.scripts[0]).toEqual({ children: appModeScript });
  });
});

// Sign-up markup is hidden from the first paint in the Android app. The server
// renders the web's sign-up layout (its hook is false on the server), so the
// markers must be on that markup, and the stylesheet's rule must key on the
// <html> attribute the pre-paint script sets.
describe("sign-up hiding before hydration (styles.css)", () => {
  const css = readFileSync(fileURLToPath(new URL("../../src/styles.css", import.meta.url)), "utf8");

  it('hides data-web-only only under html[data-app-mode="android"]', () => {
    const rule =
      /html\[data-app-mode="android"\]\s+\[data-web-only\]\s*\{[^}]*display:\s*none\s*!important/;
    expect(css).toMatch(rule);
    // every selector that names the marker is keyed on the app attribute
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = bare.split("}").map((block) => block.split("{")[0]?.trim() ?? "");
    for (const sel of selectors.filter((x) => x.includes("[data-web-only]"))) {
      expect(sel).toMatch(/^html\[data-app-mode="android"\]/);
    }
  });

  it("keeps the app's intent button and sign-in controls unmarked", () => {
    h.appMode = true;
    const app = renderRoute(AuthRoute.options.component);
    expect(app).toContain("Create your account");
    expect(app).not.toContain("data-web-only");
    expect(css).not.toMatch(/data-app-only|\.intent|OpenOnWebLink/);
  });

  it("the server's markup (the web's sign-up layout) carries the markers", () => {
    h.appMode = false;
    const html = renderRoute(AuthRoute.options.component);
    expect(html).toMatch(/<h1[^>]*data-web-only=""[^>]*>Become a creator<\/h1>/);
    expect(html).toMatch(
      /placeholder="Display name"[^>]*data-web-only=""|data-web-only=""[^>]*placeholder="Display name"/,
    );
    expect(html).toMatch(/data-web-only=""[^>]*>Create account<\/button>/);
    expect(html).toMatch(/data-web-only=""[^>]*>[^<]*Already a creator\?|Already a creator\?/);
    expect(html).not.toContain("intent://");
  });
});
