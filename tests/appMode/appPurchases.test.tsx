import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAppHidesPurchases } from "../../src/hooks/useAppHidesPurchases";
import {
  APP_PURCHASES,
  APP_PURCHASES_ATTR,
  purchasesHidden,
  type AppPurchases,
} from "../../src/lib/appPurchases";
import { Route as BillingRoute } from "../../src/routes/billing";

// The one switch for purchases and sign-up in the Android app
// (src/lib/appPurchases.ts): today "web_checkout", so the app sells Premium
// through Paystack and signs people up like the web; "play_billing" brings
// back the read-only app. The billing page is rendered in both positions.

const h = vi.hoisted(() => ({
  appMode: false,
  purchases: "web_checkout" as AppPurchases,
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
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ to, hash, children, ...rest }: { to: string; hash?: string; children?: unknown }) =>
      createElement("a", { href: `${to}${hash ? `#${hash}` : ""}`, ...rest }, children as never),
    useNavigate: () => () => undefined,
  };
});
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children?: unknown }) =>
    createElement("main", null, children as never),
}));
vi.mock("@/hooks/usePremiumBilling", () => ({
  usePremiumBilling: () => ({
    user: { id: "u1" },
    subscription: null,
    currencies: ["KES", "USD"],
    listingGaps: [],
    profileGaps: [],
    // A creator's account: the kind the page offers the promo code to.
    accountKind: "creator",
    loaded: true,
    loading: false,
    error: null,
    refresh: () => undefined,
  }),
}));
vi.mock("@/hooks/usePaystackCheckout", () => ({
  usePaystackCheckout: () => ({ openCheckout: vi.fn(), loading: false }),
}));
vi.mock("@/lib/billing-currency", () => ({
  useBillingCurrency: () => ["KES", () => undefined, ["KES", "USD"]],
}));
vi.mock("@/lib/billing.functions", () => ({
  changePremium: vi.fn(),
  premiumManageLink: vi.fn(),
  verifyPremiumPayment: vi.fn(),
}));
// The promo field's server function, the page's second *.functions module. Left unmocked it loads
// the sign-in middleware, which the "@tanstack/react-start" mock below cannot build.
vi.mock("@/lib/billing/promo.functions", () => ({ redeemCreatorYearlyPromo: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("sonner", () => ({
  toast: Object.assign(() => undefined, {
    success: () => undefined,
    error: () => undefined,
    message: () => undefined,
  }),
}));

vi.spyOn(BillingRoute, "useSearch").mockImplementation((() => ({})) as never);

afterEach(() => {
  h.appMode = false;
  h.purchases = "web_checkout";
});

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("APP_PURCHASES (the switch)", () => {
  it('is "web_checkout" today: the app takes payments and sign-ups like the web', async () => {
    // Read past this file's mock: this pins the shipped value. Moving to Play
    // Billing flips it to "play_billing" together with the Play Billing build.
    const real = await vi.importActual<typeof import("../../src/lib/appPurchases")>(
      "../../src/lib/appPurchases",
    );
    expect(real.APP_PURCHASES).toBe("web_checkout");
    expect(APP_PURCHASES_ATTR).toBe("data-app-purchases");
  });

  it("hides purchases only in the app, and only under play_billing", () => {
    expect(purchasesHidden(false, "web_checkout")).toBe(false);
    expect(purchasesHidden(false, "play_billing")).toBe(false);
    expect(purchasesHidden(true, "web_checkout")).toBe(false);
    expect(purchasesHidden(true, "play_billing")).toBe(true);
  });

  it("useAppHidesPurchases follows app mode and the switch", () => {
    const Probe = () => createElement("i", null, String(useAppHidesPurchases()));
    const read = () => renderToStaticMarkup(createElement(Probe));
    expect(read()).toBe("<i>false</i>");
    h.appMode = true;
    expect(read()).toBe("<i>false</i>");
    h.purchases = "play_billing";
    expect(read()).toBe("<i>true</i>");
    h.appMode = false;
    expect(read()).toBe("<i>false</i>");
    expect(APP_PURCHASES).toBe("play_billing"); // the mock's getter is what the hook read
  });
});

describe("billing page (/billing) in the Android app", () => {
  const BillingPage = BillingRoute.options.component!;
  const render = () => renderToStaticMarkup(createElement(BillingPage as never));

  it("today shows the web's page: plans, currency, the upgrade button and Paystack", () => {
    const web = render();
    h.appMode = true;
    const app = render();
    expect(app).toBe(web);
    const page = text(app);
    expect(page).toContain("Upgrade to Premium");
    expect(app).toContain('aria-label="Currency"');
    expect(app).toContain('id="plan-grid"');
    expect(page).toContain("Payments are processed by Paystack.");
    // A creator can redeem the launch code in the app as on the web. The form is marked, so the
    // app under Play Billing hides it before hydration too.
    expect(page).toContain("Promo code");
    expect(app).toMatch(/<form data-web-only="true"[^>]*>(?:(?!<\/form>).)*id="premium-promo"/s);
  });

  it("keeps the cancel return's reference through the router, so the page can verify it", () => {
    const validate = BillingRoute.options.validateSearch as (
      s: Record<string, unknown>,
    ) => Record<string, unknown>;
    expect(
      validate({ checkout: "cancelled", cancelled_ref: "SSC-PREMIUM-MONTHLY-20261030-ABC" }),
    ).toMatchObject({ checkout: "cancelled", cancelled_ref: "SSC-PREMIUM-MONTHLY-20261030-ABC" });
    // The cancel branch verifies before it says anything, and never says
    // "Nothing was charged" on its own (the copy lives in CANCELLED_TOAST).
    const src = readFileSync(
      fileURLToPath(new URL("../../src/routes/billing.tsx", import.meta.url)),
      "utf8",
    );
    expect(src).toContain("checkCancelledReturn(back.reference,");
    expect(src).toContain("cancelled_ref: undefined,");
    expect(src).not.toContain('"Nothing was charged."');
  });

  it("under Play Billing shows Premium's status only, with nothing to buy", () => {
    h.appMode = true;
    h.purchases = "play_billing";
    const html = render();
    const page = text(html);
    expect(page).toContain("You're on the Free plan.");
    expect(page).not.toContain("Upgrade");
    expect(html).not.toContain('aria-label="Currency"');
    expect(html).not.toContain('id="plan-grid"');
    expect(page).not.toContain("Payments are processed by Paystack.");
    expect(html).not.toContain("<button");
    // Nothing to redeem either: the promo code gives Premium, so it goes with the plans.
    expect(page).not.toContain("Promo code");
    expect(html).not.toContain("premium-promo");
  });
});

// Each surface that used to read app mode alone now reads the switch-aware
// hook, so none of them can hide a purchase in the app while it takes
// payments like the web.
describe("purchase surfaces read the switch, not app mode alone", () => {
  const read = (path: string) =>
    readFileSync(fileURLToPath(new URL(`../../src/${path}`, import.meta.url)), "utf8");
  const SURFACES = [
    "routes/auth.tsx",
    "routes/billing.tsx",
    "routes/settings.tsx",
    "components/PaystackUpgradeCard.tsx",
    "components/collab/CollabsStates.tsx",
    "components/settings/SettingsHeader.tsx",
    "components/app/WebOnly.tsx",
  ];

  it.each(SURFACES)("%s", (path) => {
    const src = read(path);
    expect(src).toContain("useAppHidesPurchases()");
    expect(src).not.toMatch(/\buseAppMode\b/);
  });

  // /auth's screens live in src/components/auth (creators-social SPEC §12): the route decides
  // with useAppHidesPurchases() which of them shows; none of them reads app mode itself.
  const AUTH_PARTS = readdirSync(
    fileURLToPath(new URL("../../src/components/auth", import.meta.url)),
  )
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => `components/auth/${name}`);

  it("finds the auth screens", () => {
    expect(AUTH_PARTS).toEqual(
      expect.arrayContaining([
        "components/auth/AuthPage.tsx",
        "components/auth/SignInForm.tsx",
        "components/auth/SignUpProfile.tsx",
        "components/auth/SignUpAccount.tsx",
        "components/auth/GoogleAgreementSheet.tsx",
      ]),
    );
  });

  it.each(AUTH_PARTS)("%s never reads app mode", (path) => {
    expect(read(path)).not.toMatch(/\buseAppMode\b/);
  });

  it("the copy-link sheet opens only while the app hides purchases", () => {
    const src = read("components/app/AppModeRoot.tsx");
    expect(src).toContain("const linksOut = useAppHidesPurchases();");
    expect(src).toContain("const linkOut = linksOut ? parseLinkOut(pathname, search) : null;");
  });
});
