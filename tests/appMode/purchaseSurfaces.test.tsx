import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BillingView, type BillingViewProps } from "../../src/components/billing/BillingView";
import type { PremiumRow } from "../../src/components/billing/premium-status";
import { CollabsNotPremium } from "../../src/components/collab/CollabsStates";
import { PaystackUpgradeCard } from "../../src/components/PaystackUpgradeCard";
import { VerifyAndPremium } from "../../src/components/account/VerifyAndPremium";
import { SettingsHeader } from "../../src/components/settings/SettingsHeader";
import { listingGaps } from "../../src/lib/billing/listing-readiness";
import { APP_COLLABS_NOT_AVAILABLE } from "../../src/lib/appModeText";

// Every control that buys, renews, upgrades or steers to a payment: hidden in
// the Android app, shown on the web. The app-mode flag is switched per test;
// the components read the same hook the app's root sets.

const h = vi.hoisted(() => ({
  appMode: false,
  subscription: null as unknown,
  loading: false,
}));

vi.mock("@/lib/appMode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/appMode")>();
  return { ...actual, useAppMode: () => h.appMode };
});

// Link renders as a plain anchor, so the markup shows where each control leads.
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ to, hash, children, ...rest }: { to: string; hash?: string; children?: unknown }) =>
      createElement("a", { href: `${to}${hash ? `#${hash}` : ""}`, ...rest }, children as never),
    useNavigate: () => () => undefined,
  };
});

vi.mock("@/hooks/usePremiumBilling", () => ({
  usePremiumBilling: () => ({
    subscription: h.subscription,
    currencies: ["KES", "USD"],
    profileGaps: [],
    listingGaps: [],
    loading: h.loading,
    loaded: !h.loading,
    user: { id: "u1" },
    error: null,
    refresh: () => undefined,
  }),
}));
vi.mock("@/lib/billing-currency", () => ({
  useBillingCurrency: () => ["KES", () => undefined, ["KES", "USD"]],
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/paystack.functions", () => ({ myDirectoryListingStatus: () => undefined }));
vi.mock("sonner", () => ({
  toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined }),
}));

afterEach(() => {
  h.appMode = false;
  h.subscription = null;
  h.loading = false;
});

const NOW = new Date("2026-10-19T12:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
// The cards compare dates with the real clock: freeze it at NOW so the fixtures don't age.
beforeAll(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterAll(() => {
  vi.useRealTimers();
});

function row(over: Partial<PremiumRow> = {}): PremiumRow {
  return {
    id: "row-1",
    user_id: "u1",
    plan: "premium",
    status: "active",
    billing_interval: "monthly",
    payment_method: "paystack",
    payment_channel: "card",
    currency: "KES",
    amount_paid: 650,
    started_at: day(-20),
    current_period_start: day(-20),
    current_period_end: day(10),
    expires_at: day(10),
    auto_renew: true,
    cancel_at_period_end: false,
    pending_plan: null,
    pending_billing: null,
    pending_effective_at: null,
    pending_requested_at: null,
    previous_plan: null,
    previous_plan_ended_at: null,
    payment_failed_at: null,
    paystack_customer_code: "CUS_x",
    paystack_subscription_code: "SUB_x",
    paystack_plan_code: "PLN_x",
    paystack_card_brand: "visa",
    paystack_card_last4: "4242",
    paystack_next_payment_date: day(10),
    ...over,
  };
}

/** Decodes the entities React escapes, so the checks read the visible text. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const noop = () => undefined;
const incompleteProfile = listingGaps({
  display_name: "",
  avatar_url: null,
  bio: "",
  niche: null,
  region: null,
  city: null,
  languages: [],
});

function billingProps(over: Partial<BillingViewProps> = {}): BillingViewProps {
  return {
    subscription: null,
    currency: "KES",
    setCurrency: noop,
    currencies: ["KES", "USD"],
    billing: "monthly",
    setBilling: noop,
    onUpgrade: noop,
    onDowngrade: noop,
    onCancelPending: noop,
    onRenew: noop,
    onManageCard: noop,
    busy: { change: false, manage: false, confirming: false },
    now: NOW.toISOString(),
    listingGaps: [],
    profileGaps: [],
    ...over,
  };
}

const render = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

describe("billing page (BillingView)", () => {
  it("on the web a Free account can upgrade, and the plan cards show", () => {
    const html = render(createElement(BillingView, billingProps({ section: "all" })));
    expect(text(html)).toContain("Upgrade to Premium");
    expect(html).toContain('aria-label="Currency"');
  });

  it("in the app a Free account sees its status only: no upgrade, no plan cards, no currency", () => {
    h.appMode = true;
    const html = render(
      createElement(BillingView, billingProps({ section: "status", appMode: true })),
    );
    const page = text(html);
    expect(page).toContain("You're on the Free plan.");
    expect(page).not.toContain("Upgrade");
    expect(html).not.toContain("<button");
    expect(html).not.toContain('aria-label="Currency"');
    expect(html).not.toContain('aria-label="Billing period"');
    expect(page).not.toContain("Be seen by brands");
  });

  it("on the web a Premium account can renew when its period is near the end", () => {
    const html = render(
      createElement(
        BillingView,
        billingProps({
          subscription: row({ auto_renew: false, current_period_end: day(3), expires_at: day(3) }),
          section: "status",
        }),
      ),
    );
    expect(text(html)).toContain("Renew ·");
  });

  it("in the app a Premium account reads its renewal with no renew, card or manage button", () => {
    h.appMode = true;
    const html = render(
      createElement(
        BillingView,
        billingProps({
          subscription: row({ payment_failed_at: day(-1) }),
          section: "status",
          appMode: true,
        }),
      ),
    );
    const page = text(html);
    expect(page).toContain("Your last payment failed.");
    expect(page).not.toMatch(/Renew|Update card|Manage card|Keep Premium|Undo/);
    expect(html).not.toContain("<button");
  });

  it("on the web a new Premium with an incomplete profile sees the checklist; the app does not", () => {
    const web = render(
      createElement(
        BillingView,
        billingProps({ listingGaps: incompleteProfile, section: "status" }),
      ),
    );
    expect(text(web)).toContain("Complete your profile to go Premium");

    h.appMode = true;
    const app = render(
      createElement(
        BillingView,
        billingProps({ listingGaps: incompleteProfile, section: "status", appMode: true }),
      ),
    );
    expect(text(app)).not.toContain("Complete your profile");
    expect(text(app)).not.toContain("go Premium");
  });
});

describe("settings Premium card (PaystackUpgradeCard)", () => {
  it("on the web a Free account sees the upgrade card with its payment button", () => {
    const page = text(render(createElement(PaystackUpgradeCard)));
    expect(page).toContain("Be seen by brands");
    expect(page).toContain("See plans and pay");
  });

  it("in the app a Free account sees no Premium card at all", () => {
    h.appMode = true;
    expect(render(createElement(PaystackUpgradeCard))).toBe("");
  });

  it("on the web shows a loading placeholder while the plan loads", () => {
    h.loading = true;
    expect(text(render(createElement(PaystackUpgradeCard)))).toContain("Loading Premium");
  });

  it("in the app shows nothing at all while the plan loads, not even a placeholder", () => {
    h.appMode = true;
    h.loading = true;
    expect(render(createElement(PaystackUpgradeCard))).toBe("");
  });

  it("on the web a Premium account can manage Premium", () => {
    h.subscription = row();
    expect(text(render(createElement(PaystackUpgradeCard)))).toContain("Manage Premium");
  });

  it("in the app a Premium account reads its status with no link to billing", () => {
    h.appMode = true;
    h.subscription = row();
    const html = render(createElement(PaystackUpgradeCard));
    expect(text(html)).toContain("Premium renews on");
    expect(text(html)).not.toContain("Manage Premium");
    expect(html).not.toContain('href="/billing"');
  });
});

describe("collabs for a Free account (CollabsNotPremium)", () => {
  it("on the web shows the Premium card, with its payment button", () => {
    const page = text(render(createElement(CollabsNotPremium)));
    expect(page).toContain("Be seen by brands");
    expect(page).toContain("See plans and pay");
  });

  it("in the app shows a neutral line in its place, and no Premium card", () => {
    h.appMode = true;
    const page = text(render(createElement(CollabsNotPremium)));
    expect(page).toContain(APP_COLLABS_NOT_AVAILABLE);
    expect(page).not.toContain("Be seen by brands");
    expect(page).not.toContain("See plans and pay");
  });
});

describe("account page upgrade link (VerifyAndPremium)", () => {
  const free = { verified: false, is_premium: false, handle: "amani" };

  it("on the web links a Free account to upgrade", () => {
    const html = render(createElement(VerifyAndPremium, { profile: free }));
    expect(html).toContain('href="/billing"');
    expect(text(html)).toContain("Upgrade to Premium");
  });

  it("in the app shows no upgrade link", () => {
    h.appMode = true;
    expect(render(createElement(VerifyAndPremium, { profile: free }))).toBe("");
  });

  it("keeps the booking-link module for a verified Premium creator in both modes", () => {
    const profile = { verified: true, is_premium: true, handle: "amani" };
    expect(text(render(createElement(VerifyAndPremium, { profile })))).toContain(
      "Share booking link",
    );
    h.appMode = true;
    expect(text(render(createElement(VerifyAndPremium, { profile })))).toContain(
      "Share booking link",
    );
  });
});

describe("settings jump bar (SettingsHeader)", () => {
  it("on the web includes the Premium section; the app drops that jump only", () => {
    const web = render(createElement(SettingsHeader, { ready: false }));
    expect(web).toContain('href="#premium"');
    expect(web).toContain('href="#account"');

    h.appMode = true;
    const app = render(createElement(SettingsHeader, { ready: false }));
    expect(app).not.toContain('href="#premium"');
    expect(app).toContain('href="#alerts"');
    expect(app).toContain('href="#account"');
  });
});

// The profile section's line is a literal in the route; the route renders its form only
// after the profile loads (an effect), so the line is checked in the source.
describe("settings profile line (settings.tsx)", () => {
  const src = readFileSync(
    fileURLToPath(new URL("../../src/routes/settings.tsx", import.meta.url)),
    "utf8",
  );
  const literal = (name: string) =>
    src.match(new RegExp(`const ${name} =\\s*"([^"]+)"`))?.[1] ?? "";

  it("on the web promises the Premium sync; the app's line does not mention Premium", () => {
    expect(literal("PROFILE_DESCRIPTION")).toContain(
      "Changes sync automatically once you're premium",
    );
    const app = literal("APP_PROFILE_DESCRIPTION");
    expect(app).toContain("What brands see in the SokoSauti creator directory.");
    expect(app).not.toMatch(/premium|upgrade|\bpay|sync/i);
    expect(src).toContain("description={appMode ? APP_PROFILE_DESCRIPTION : PROFILE_DESCRIPTION}");
  });
});
