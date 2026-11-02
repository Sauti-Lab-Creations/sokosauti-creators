import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route as AuthRoute } from "../../src/routes/auth";
import { AuthPage, type AuthPreset } from "../../src/components/auth/AuthPage";
import { useAppHidesPurchases } from "../../src/hooks/useAppHidesPurchases";
import { Route as TermsRoute } from "../../src/routes/terms";
import { Route as PrivacyRoute } from "../../src/routes/privacy";
import { Route as RootRoute } from "../../src/routes/__root";
import { appModeScript } from "../../src/lib/appMode";
import type { AppPurchases } from "../../src/lib/appPurchases";

// The sign-in page on the web and in the app (today, "web_checkout", and
// under "play_billing"), the legal pages' links and the root's pre-paint
// script. Rendered to a string; the page's services are stubbed.

const h = vi.hoisted(() => ({
  appMode: false,
  purchases: "web_checkout" as AppPurchases,
  search: {} as { mode?: "signin" | "signup"; step?: "account" },
}));

vi.mock("@/lib/appMode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/appMode")>();
  return { ...actual, useAppMode: () => h.appMode };
});
vi.mock("@/lib/appPurchases", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/appPurchases")>();
  return {
    ...actual,
    get APP_PURCHASES() {
      return h.purchases;
    },
  };
});

/** The Android app once purchases move to Google Play Billing. */
function playBillingApp() {
  h.appMode = true;
  h.purchases = "play_billing";
}
/** The Android app today: sign-up and purchases work like the web. */
function webCheckoutApp() {
  h.appMode = true;
  h.purchases = "web_checkout";
}
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ to, hash, children, ...rest }: { to: string; hash?: string; children?: unknown }) =>
      createElement("a", { href: `${to}${hash ? `#${hash}` : ""}`, ...rest }, children as never),
    useNavigate: () => () => undefined,
    // /auth reads the history entry's state (Forgot opened from /reset-password).
    useLocation: () => ({ pathname: "/auth", state: {} }),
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

/**
 * /auth with values in memory: sign-up step 2 (`?step=account`) or step 1 with the Google sheet.
 * The page gets what the route gives it: `useAppHidesPurchases()` and the search.
 */
const STEP2: AuthPreset = { name: "Ian Kamau", handle: "ian_creates", email: "ian@example.com" };
function renderAuth(preset: AuthPreset) {
  function WithValues() {
    return createElement(AuthPage, {
      signupOnWeb: useAppHidesPurchases(),
      search: h.search,
      preset,
    });
  }
  return renderToStaticMarkup(createElement(WithValues));
}

// The page reads ?mode through its route; rendered without a router, the search is stubbed.
vi.spyOn(AuthRoute, "useSearch").mockImplementation((() => h.search) as never);
beforeEach(() => {
  h.search = {};
  h.appMode = false;
  h.purchases = "web_checkout";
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

  it("validates ?step: only sign-up's second step, account, is kept", () => {
    const validate = AuthRoute.options.validateSearch as (s: Record<string, unknown>) => unknown;
    expect(validate({ step: "account" })).toEqual({ step: "account" });
    expect(validate({ mode: "signin", step: "account" })).toEqual({
      mode: "signin",
      step: "account",
    });
    for (const step of ["profile", "2", "", 1, null]) {
      expect((validate({ step }) as { step?: string }).step).toBeUndefined();
    }
  });

  it("?step=account with nothing typed in memory shows step 1, never an empty step 2", () => {
    h.search = { step: "account" };
    const page = text(renderRoute(AuthRoute.options.component));
    expect(page).toContain("Become a creator");
    expect(page).toContain("Step 1 of 2");
    expect(page).not.toContain("I agree to the");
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

  it("in the app today is the web's page: sign-up by default, ?mode=signin on sign-in", () => {
    webCheckoutApp();
    // Step 1: who you are.
    const signup = renderRoute(AuthPage);
    expect(text(signup)).toContain("Become a creator");
    expect(signup).toContain('placeholder="Display name"');
    expect(text(signup)).toContain("Continue with Google");
    expect(text(signup)).toContain("Already a creator?");
    expect(signup).not.toContain("intent://");
    expect(text(signup)).not.toContain("Opens in your browser");
    // Step 2: how you sign in, and the two unticked boxes.
    h.search = { step: "account" };
    const account = renderAuth(STEP2);
    expect(text(account)).toContain("Last step, Ian.");
    expect(text(account)).toContain("I agree to the Privacy Policy");
    expect(text(account)).toContain("I agree to the Terms & Conditions");
    expect(text(account)).toContain("Create account");
    expect(account).not.toContain("intent://");
    h.search = {};

    h.search = { mode: "signin" };
    const signin = text(renderRoute(AuthPage));
    expect(signin).toContain("Welcome back");
    expect(signin).toContain("New here?");
    expect(signin).not.toContain("Create your account");
    expect(signin).not.toContain("New to SokoSauti Creators?");
  });

  it("in the app today renders exactly the web's markup", () => {
    for (const search of [{}, { mode: "signin" as const }, { mode: "signup" as const }]) {
      h.search = search;
      h.appMode = false;
      const web = renderRoute(AuthPage);
      webCheckoutApp();
      expect(renderRoute(AuthPage)).toBe(web);
    }
  });

  it("in the app today renders exactly the web's markup for step 2 and the Google sheet", () => {
    const cases: Array<[typeof h.search, AuthPreset]> = [
      [{ step: "account" }, STEP2],
      [{}, { sheet: true }],
      [{}, { name: "Ian Kamau", handle: "ian_creates", sheet: true }],
    ];
    for (const [search, preset] of cases) {
      h.search = search;
      h.appMode = false;
      h.purchases = "web_checkout";
      const web = renderAuth(preset);
      webCheckoutApp();
      expect(renderAuth(preset)).toBe(web);
    }
  });

  it("the agreement: two separate unticked boxes, links in a new tab, on step 2 and in the Google sheet", () => {
    h.search = { step: "account" };
    const account = renderAuth(STEP2);
    h.search = {};
    const sheet = renderAuth({ sheet: true });
    expect(text(sheet)).toContain("One thing first");
    for (const html of [account, sheet]) {
      const boxes = html.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [];
      expect(boxes).toHaveLength(2);
      for (const box of boxes) expect(box).not.toMatch(/\bchecked\b/);
      expect(html).toMatch(
        /<a href="\/privacy" target="_blank" rel="noopener noreferrer"[^>]*>Privacy Policy<\/a>/,
      );
      expect(html).toMatch(
        /<a href="\/terms" target="_blank" rel="noopener noreferrer"[^>]*>Terms &amp; Conditions<\/a>/,
      );
    }
  });

  it("under Play Billing a preset never shows sign-up: step 2 and the sheet stay hidden", () => {
    playBillingApp();
    for (const [search, preset] of [
      [{ step: "account" as const }, STEP2],
      [{}, { sheet: true }],
    ] as const) {
      h.search = search;
      const page = text(renderAuth(preset));
      expect(page).toContain("Welcome back");
      expect(page).not.toContain("I agree to the");
      expect(page).not.toContain("One thing first");
      expect(page).not.toContain("Create account");
    }
  });

  it("in the app under Play Billing opens on sign-in whatever ?mode says", () => {
    playBillingApp();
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
    expect(page).toContain("Continue");
    expect(page).toContain("Already a creator?");
    expect(page).toContain("Continue with Google");
    expect(html).not.toContain("intent://");
    // Google comes first, before the email fields.
    expect(page.indexOf("Continue with Google")).toBeLessThan(page.indexOf("Display name"));
  });

  it("in the app under Play Billing opens on sign-in only, with sign-up as a button to the web", () => {
    playBillingApp();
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

  it("in the app under Play Billing shows no in-app sign-up form or toggle", () => {
    playBillingApp();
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
  it("terms: the Premium billing link is on the web and in the app today, not under Play Billing", () => {
    h.appMode = false;
    const web = renderRoute(TermsRoute.options.component);
    expect(web).toContain('href="/billing"');
    expect(text(web)).toContain(
      "You can cancel or change your plan on the Premium & Billing page.",
    );

    webCheckoutApp();
    expect(renderRoute(TermsRoute.options.component)).toBe(web);

    playBillingApp();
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
      /Your SokoSauti creator listing ?, if SokoSauti can't remove it[^.]*\. SokoSauti hides it from the creator directory instead\./,
    );
    expect(t).toMatch(/Hosting backups:[^.]*for up to 30 days after you delete your account/);
    expect(t).toContain("Opt-out records:");
    expect(t).toContain("the full list of what we keep");
  });

  it("terms §5 and §6: the brand ad licence the creator agrees to per booking (licence v2, C5)", () => {
    const t = text(renderRoute(TermsRoute.options.component));
    // §5's general licence is scoped: only a brand runs the creator's work as an ad.
    expect(t).toContain(
      "license to display, distribute, and promote your content on the Platform. This doesn't let SokoSauti or anyone else run your work as an ad; only a brand can, under the brand ad licence below.",
    );
    expect(t).toContain(
      "Brand ad licence. When you accept a booking from a brand on SokoSauti with “Accept and agree”, you agree to the brand ad licence shown in that booking (“Read the collaboration terms”); that text is what applies to the booking.",
    );
    expect(t).toContain(
      "each post you deliver stays your own post with the “Paid partnership” label and only you decide whether it stays up; a version the brand sent back is never saved for it;",
    );
    expect(t).toContain(
      "with “Ad”, its own text and a “Visit advertiser” button, and SokoSauti never adds your username or caption to it. SokoSauti keeps the brand's copy, reviews every ad and enforces these limits. You keep ownership of your work.",
    );
    // §6: SokoSauti runs bookings made through it; it is no party to deals made outside it.
    expect(t).toContain(
      "The Platform facilitates brand collaborations and fan subscriptions. For collaborations booked through SokoSauti, SokoSauti runs the booking, the payment and the brand ad licence in §5: it adds the “Paid partnership” label, with the brand's name and your username, to the posts you make for those bookings, and the “Ad” label to a brand's ads. SokoSauti is not a party to deals made outside it; for those, use the Brand deal label. Creators are responsible for delivering agreed-upon content and complying with applicable advertising disclosure laws.",
    );
    expect(t).not.toContain("We are not a party to any agreement between creators and brands");
    expect(t).not.toMatch(/credited to you/);
    // §5 and §6 changed for licence v2 and publish in step 1, which can't be before November 2026:
    // a creator who read the Terms in October sees they changed (LICENCE-V2 C5). Privacy is unchanged.
    expect(t).toContain("Last updated: November 2026");
    expect(t).not.toContain("Last updated: October 2026");
  });

  it("terms and privacy both point to the account deletion page, in every mode", () => {
    for (const [appMode, purchases] of [
      [false, "web_checkout"],
      [true, "web_checkout"],
      [true, "play_billing"],
    ] as const) {
      h.appMode = appMode;
      h.purchases = purchases;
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

// Sign-up markup is hidden from the first paint in the Android app under Play
// Billing. The server renders the web's sign-up layout (its hook is false on
// the server), so the markers must be on that markup, and the stylesheet's
// rule must key on both <html> attributes the pre-paint script sets: app mode
// and the APP_PURCHASES switch. With "web_checkout" (today) nothing hides.
describe("sign-up hiding before hydration (styles.css)", () => {
  const css = readFileSync(fileURLToPath(new URL("../../src/styles.css", import.meta.url)), "utf8");
  const KEY = /^html\[data-app-mode="android"\]\[data-app-purchases="play_billing"\]\s/;

  it('hides data-web-only only under html[data-app-mode="android"][data-app-purchases="play_billing"]', () => {
    const rule =
      /html\[data-app-mode="android"\]\[data-app-purchases="play_billing"\]\s+\[data-web-only\]\s*\{[^}]*display:\s*none\s*!important/;
    expect(css).toMatch(rule);
    // every selector that names the marker is keyed on both attributes, so the
    // app today ("web_checkout") and the web hide nothing
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = bare.split("}").map((block) => block.split("{")[0]?.trim() ?? "");
    const marked = selectors.filter((x) => x.includes("[data-web-only]"));
    expect(marked.length).toBeGreaterThan(0);
    for (const sel of marked) {
      for (const part of sel.split(",")) expect(part.trim()).toMatch(KEY);
    }
    expect(bare).not.toMatch(/data-app-purchases="web_checkout"/);
  });

  it("keeps the Play Billing app's intent button and sign-in controls unmarked", () => {
    playBillingApp();
    const app = renderRoute(AuthRoute.options.component);
    expect(app).toContain("Create your account");
    expect(app).not.toContain("data-web-only");
    expect(css).not.toMatch(/data-app-only|\.intent|OpenOnWebLink/);
  });

  it("the server's markup (the web's sign-up layout) carries the markers", () => {
    h.appMode = false;
    const html = renderRoute(AuthRoute.options.component);
    expect(html).toMatch(/<h1[^>]*data-web-only=""[^>]*>Become a creator\.<\/h1>/);
    // The step rail, the Google pill, the form with the Display name field, the switch line.
    expect(html).toMatch(
      /<span[^>]*data-web-only=""[^>]*>(?:(?!<\/span>\s*<\/div>).)*Step 1 of 2/s,
    );
    expect(html).toMatch(
      /<button[^>]*data-web-only=""[^>]*>(?:(?!<\/button>).)*Continue with Google/s,
    );
    expect(html).toMatch(
      /<form[^>]*data-web-only=""[^>]*>(?:(?!<\/form>).)*placeholder="Display name"/s,
    );
    expect(html).toMatch(/<p[^>]*data-web-only=""[^>]*>Already a creator\?/);
    expect(html).not.toContain("intent://");
  });

  it("step 2's markup carries the markers too (title, lede, chip, form)", () => {
    h.appMode = false;
    h.search = { step: "account" };
    const html = renderAuth(STEP2);
    expect(html).toMatch(/<h1[^>]*data-web-only=""[^>]*>Last step, Ian\.<\/h1>/);
    expect(html).toMatch(/<p[^>]*data-web-only=""[^>]*>You&#x27;ll sign in with these\./);
    expect(html).toMatch(
      /<button[^>]*aria-label="Profile: Ian Kamau, @ian_creates\. Change"[^>]*data-web-only=""/,
    );
    expect(html).toMatch(/<form[^>]*data-web-only=""[^>]*>(?:(?!<\/form>).)*I agree to the/s);
    expect(html).toMatch(
      /<form[^>]*data-web-only=""[^>]*>(?:(?!<\/form>).)*Create account<\/button>/s,
    );
  });
});
