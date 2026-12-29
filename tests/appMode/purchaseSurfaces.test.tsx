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
import { ProfileHero } from "../../src/components/settings/ProfileHero";
import { listingGaps } from "../../src/lib/billing/listing-readiness";
import { whoseCollabs } from "../../src/lib/collab/whoseCollabs";
import { APP_COLLABS_NOT_AVAILABLE } from "../../src/lib/appModeText";
import type { AppPurchases } from "../../src/lib/appPurchases";

// Every control that buys, renews, upgrades or steers to a payment: shown on
// the web and in the Android app while it takes payments like the web
// (APP_PURCHASES = "web_checkout", today), hidden in the app under
// "play_billing". The app-mode flag and the switch are set per test; the
// components read the same hook and constant the app does.

const h = vi.hoisted(() => ({
  appMode: false,
  purchases: "web_checkout" as AppPurchases,
  subscription: null as unknown,
  loading: false,
  accountKind: "creator" as "creator" | "brand" | null,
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
/** The Android app today: purchases and sign-up work like the web. */
function webCheckoutApp() {
  h.appMode = true;
  h.purchases = "web_checkout";
}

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
    // A creator account unless a test says brand: Settings' card lists that kind's Premium
    // (src/components/billing/copy.ts).
    accountKind: h.accountKind,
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
  h.purchases = "web_checkout";
  h.subscription = null;
  h.loading = false;
  h.accountKind = "creator";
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

  it("read-only (the app under Play Billing) a Free account sees its status only: no upgrade, no plan cards, no currency", () => {
    playBillingApp();
    const html = render(
      createElement(BillingView, billingProps({ section: "status", readOnly: true })),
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

  it("read-only a Premium account reads its renewal with no renew, card or manage button", () => {
    playBillingApp();
    const html = render(
      createElement(
        BillingView,
        billingProps({
          subscription: row({ payment_failed_at: day(-1) }),
          section: "status",
          readOnly: true,
        }),
      ),
    );
    const page = text(html);
    expect(page).toContain("Your last payment failed.");
    expect(page).not.toMatch(/Renew|Update card|Manage card|Keep Premium|Undo/);
    expect(html).not.toContain("<button");
  });

  it("on the web a new Premium with an incomplete profile sees the checklist; read-only does not", () => {
    const web = render(
      createElement(
        BillingView,
        billingProps({ listingGaps: incompleteProfile, section: "status" }),
      ),
    );
    expect(text(web)).toContain("Complete your profile to go Premium");

    playBillingApp();
    const app = render(
      createElement(
        BillingView,
        billingProps({ listingGaps: incompleteProfile, section: "status", readOnly: true }),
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

  it("in the app today a Free account sees the same upgrade card and payment button", () => {
    webCheckoutApp();
    const page = text(render(createElement(PaystackUpgradeCard)));
    expect(page).toContain("Be seen by brands");
    expect(page).toContain("See plans and pay");
  });

  it("in the app under Play Billing a Free account sees no Premium card at all", () => {
    playBillingApp();
    expect(render(createElement(PaystackUpgradeCard))).toBe("");
  });

  it("on the web shows a loading placeholder while the plan loads", () => {
    h.loading = true;
    expect(text(render(createElement(PaystackUpgradeCard)))).toContain("Loading Premium");
  });

  it("in the app today shows the same loading placeholder", () => {
    webCheckoutApp();
    h.loading = true;
    expect(text(render(createElement(PaystackUpgradeCard)))).toContain("Loading Premium");
  });

  it("in the app under Play Billing shows nothing at all while the plan loads, not even a placeholder", () => {
    playBillingApp();
    h.loading = true;
    expect(render(createElement(PaystackUpgradeCard))).toBe("");
  });

  it("on the web a Premium account can manage Premium", () => {
    h.subscription = row();
    expect(text(render(createElement(PaystackUpgradeCard)))).toContain("Manage Premium");
  });

  it("in the app today a Premium account can manage Premium, with the web's status line", () => {
    webCheckoutApp();
    h.subscription = row();
    const html = render(createElement(PaystackUpgradeCard));
    expect(text(html)).toContain("Manage Premium");
    expect(html).toContain('href="/billing"');
  });

  it("in the app under Play Billing a Premium account reads its status with no link to billing", () => {
    playBillingApp();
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

  it("in the app today shows the same Premium card, with its payment button", () => {
    webCheckoutApp();
    const page = text(render(createElement(CollabsNotPremium)));
    expect(page).toContain("Be seen by brands");
    expect(page).toContain("See plans and pay");
    expect(page).not.toContain(APP_COLLABS_NOT_AVAILABLE);
  });

  it("in the app under Play Billing shows a neutral line in its place, and no Premium card", () => {
    playBillingApp();
    const page = text(render(createElement(CollabsNotPremium)));
    expect(page).toContain(APP_COLLABS_NOT_AVAILABLE);
    expect(page).not.toContain("Be seen by brands");
    expect(page).not.toContain("See plans and pay");
  });
});

describe("a brand account (owner, 2 Nov 2026: brands are never listed; Premium says what a brand gets)", () => {
  it("Settings' card on Free offers the brand's Premium: the verification badge, and says brands aren't listed", () => {
    h.accountKind = "brand";
    const page = text(render(createElement(PaystackUpgradeCard)));
    expect(page).toContain("Get your brand verified");
    expect(page).toContain(
      "Verification badge on your brand profile, posts, comments, chats and stories",
    );
    expect(page).toContain("Brand accounts aren't listed in the Creator Directory.");
    expect(page).toContain("See plans and pay");
    for (const creatorOnly of [
      "Be seen by brands",
      "booking link",
      "rate card",
      "Collabs",
      "M-Pesa",
    ]) {
      expect(page).not.toContain(creatorOnly);
    }
  });

  it("Settings' card on Premium shows no directory line for a brand", () => {
    h.accountKind = "brand";
    h.subscription = row();
    const page = text(render(createElement(PaystackUpgradeCard)));
    expect(page).toContain("Manage Premium");
    expect(page).not.toMatch(/directory/i);
  });

  it("Collabs on Free tells a brand it is for creators, and sells it no Premium", () => {
    h.accountKind = "brand";
    const page = text(render(createElement(CollabsNotPremium, { isBrand: true })));
    expect(page).toContain("Collabs are for creator accounts");
    expect(page).not.toContain("See plans and pay");
    expect(page).not.toContain("Brands find you");
  });

  // Review T1/R1: a Premium brand used to get Premium Collabs, with a Creator Directory line, an
  // availability "brands see", a booking link and "Brands … book you at your rates": none of it
  // true for an account that is never listed.
  it("Collabs on Premium gives a brand the same brand line, never Premium Collabs", () => {
    expect(whoseCollabs({ is_premium: true, is_brand: true })).toBe("brand");
    expect(whoseCollabs({ is_premium: false, is_brand: true })).toBe("brand");
    expect(whoseCollabs({ is_premium: true, is_brand: false })).toBe("premium");
    expect(whoseCollabs({ is_premium: false })).toBe("free");
    const route = readFileSync(
      fileURLToPath(new URL("../../src/routes/collaborations.tsx", import.meta.url)),
      "utf8",
    );
    const page = route.slice(route.indexOf("function CollabsPage"));
    const body = page.slice(0, page.indexOf("\n}\n"));
    // PremiumCollabs only for a creator; the brand line for a brand, whatever its plan.
    expect(body).toContain('whose === "premium" ? (');
    expect(body).toContain('<CollabsNotPremium isBrand={whose === "brand"} />');
    expect(body).not.toMatch(/isPremium \?/);
    const brandPage = text(render(createElement(CollabsNotPremium, { isBrand: true })));
    for (const listingWord of [
      "Your booking page",
      "Brands see",
      "booking link",
      "book you at your rates",
      "Finish your directory profile",
    ]) {
      expect(brandPage).not.toContain(listingWord);
    }
  });

  it("a Premium brand's own profile has no booking link (it has no directory profile to open)", () => {
    const profile = { verified: true, is_premium: true, handle: "acme", is_brand: true };
    expect(render(createElement(VerifyAndPremium, { profile }))).toBe("");
    // A Free brand still sees the way to upgrade.
    const free = { verified: false, is_premium: false, handle: "acme", is_brand: true };
    expect(text(render(createElement(VerifyAndPremium, { profile: free })))).toContain(
      "Upgrade to Premium",
    );
  });
});

describe("account page upgrade link (VerifyAndPremium)", () => {
  const free = { verified: false, is_premium: false, handle: "amani" };

  it("on the web links a Free account to upgrade", () => {
    const html = render(createElement(VerifyAndPremium, { profile: free }));
    expect(html).toContain('href="/billing"');
    expect(text(html)).toContain("Upgrade to Premium");
  });

  it("in the app today links a Free account to upgrade, like the web", () => {
    webCheckoutApp();
    const html = render(createElement(VerifyAndPremium, { profile: free }));
    expect(html).toContain('href="/billing"');
    expect(text(html)).toContain("Upgrade to Premium");
  });

  it("in the app under Play Billing shows no upgrade link", () => {
    playBillingApp();
    expect(render(createElement(VerifyAndPremium, { profile: free }))).toBe("");
  });

  it("keeps the booking-link module for a listed verified Premium creator in every mode", () => {
    const profile = { verified: true, is_premium: true, handle: "amani" };
    const listed = { profile, listing: "listed" as const };
    expect(text(render(createElement(VerifyAndPremium, listed)))).toContain("Share booking link");
    for (const mode of [webCheckoutApp, playBillingApp]) {
      mode();
      expect(text(render(createElement(VerifyAndPremium, listed)))).toContain("Share booking link");
    }
  });

  // Review T7: the booking link opens the Creator Directory profile, which a Premium creator with
  // an incomplete profile (or a push not yet confirmed) doesn't have.
  it("offers the booking link only once the listing is live; until then the profile link and why", () => {
    const profile = { verified: true, is_premium: true, handle: "amani" };
    const pending = render(createElement(VerifyAndPremium, { profile, listing: "pending" }));
    expect(text(pending)).toContain("Share profile link");
    expect(text(pending)).not.toContain("Share booking link");
    expect(pending).toContain('aria-label="Copy profile link"');
    expect(text(pending)).toContain(
      "Your booking link comes once your Creator Directory profile is live.",
    );
    // An incomplete profile (as for @its_ian): the way to finish it.
    expect(pending).toContain('href="/settings#profile"');
    expect(text(pending)).toContain("Finish your profile");
    // A complete profile whose push isn't confirmed yet: no Settings link.
    const complete = {
      ...profile,
      display_name: "Amani",
      avatar_url: "https://example.test/a.jpg",
      bio: "Fashion and lifestyle creator based in Nairobi.",
      niche: "Fashion",
      region: "Kenya",
      city: "Nairobi",
      languages: ["English"],
    };
    const waiting = render(createElement(VerifyAndPremium, { profile: complete, listing: null }));
    expect(text(waiting)).toContain("Share profile link");
    expect(waiting).not.toContain("/settings");
    // Still loading: a placeholder of the buttons' height, no link of either kind.
    const loading = text(render(createElement(VerifyAndPremium, { profile })));
    expect(loading).not.toContain("Share");
  });
});

describe("settings jump bar (SettingsHeader)", () => {
  it("on the web and in the app today includes the Premium section; under Play Billing the app drops that jump only", () => {
    const web = render(createElement(SettingsHeader, { ready: false }));
    expect(web).toContain('href="#premium"');
    expect(web).toContain('href="#account"');

    webCheckoutApp();
    expect(render(createElement(SettingsHeader, { ready: false }))).toBe(web);

    playBillingApp();
    const app = render(createElement(SettingsHeader, { ready: false }));
    expect(app).not.toContain('href="#premium"');
    expect(app).toContain('href="#alerts"');
    expect(app).toContain('href="#account"');
  });
});

// Review T6: only a Premium creator is pushed to the Creator Directory (a profile save pushes only
// while Premium), so the meter's complete line says brands see the profile only then.
describe("settings directory meter line (ProfileHero)", () => {
  const hero = (over: { premium?: boolean; unsaved?: boolean; readOnly?: boolean }) =>
    text(
      render(
        createElement(ProfileHero, {
          name: "Amani",
          handle: "amani",
          avatarUrl: null,
          coverUrl: null,
          gaps: [],
          unsaved: false,
          uploadingAvatar: false,
          uploadingCover: false,
          onPickAvatar: noop,
          onPickCover: noop,
          onFocusGap: noop,
          ...over,
        }),
      ),
    );

  it("a Premium creator's complete profile is the one brands see", () => {
    expect(hero({ premium: true })).toContain(
      "Brands in the SokoSauti Creator Directory can see your full profile.",
    );
    expect(hero({ premium: true, unsaved: true })).toContain(
      "Brands will see your full profile once you save.",
    );
  });

  it("a Free creator's is ready, not seen: the web says Creator Premium lists it; Play Billing doesn't", () => {
    const free = hero({});
    expect(free).toContain(
      "Ready for the SokoSauti Creator Directory. Creator Premium lists it there.",
    );
    expect(free).not.toMatch(/can see your full profile|Brands will see/);
    expect(hero({ unsaved: true })).toContain(
      "Save, and it's ready for the SokoSauti Creator Directory.",
    );
    const app = hero({ readOnly: true });
    expect(app).toContain("Ready for the SokoSauti Creator Directory.");
    expect(app).not.toMatch(/premium|upgrade|\bpay/i);
  });

  it("settings passes the Premium mirror and the switch-aware read-only flag", () => {
    const src = readFileSync(
      fileURLToPath(new URL("../../src/routes/settings.tsx", import.meta.url)),
      "utf8",
    );
    expect(src).toMatch(
      /<ProfileHero[\s\S]*?premium=\{!!profile\.is_premium\}[\s\S]*?readOnly=\{readOnly\}/,
    );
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

  it("on the web promises the Premium sync; the Play Billing app's line does not mention Premium", () => {
    expect(literal("PROFILE_DESCRIPTION")).toContain(
      "Changes sync automatically once you're premium",
    );
    const app = literal("APP_PROFILE_DESCRIPTION");
    expect(app).toContain("What brands see in the SokoSauti Creator Directory.");
    expect(app).not.toMatch(/premium|upgrade|\bpay|sync/i);
    expect(src).toMatch(
      /isBrand\s*\?\s*BRAND_PROFILE_DESCRIPTION\s*:\s*readOnly\s*\?\s*APP_PROFILE_DESCRIPTION\s*:\s*PROFILE_DESCRIPTION/,
    );
    // A brand account is never listed: its line says so and promises no Premium sync.
    const brand = literal("BRAND_PROFILE_DESCRIPTION");
    expect(brand).toContain("Brand accounts aren't listed in the Creator Directory.");
    expect(brand).not.toMatch(/premium|upgrade|\bpay|sync/i);
    // The social section: a brand's line doesn't say brands see its handles, and its fields
    // drop the directory's note on reach.
    expect(literal("SOCIAL_DESCRIPTION")).toContain("Show brands where else you create.");
    expect(literal("BRAND_SOCIAL_DESCRIPTION")).not.toMatch(/brands|directory/i);
    expect(src).toMatch(/isBrand\s*\?\s*BRAND_SOCIAL_DESCRIPTION\s*:\s*SOCIAL_DESCRIPTION/);
    expect(src).toMatch(/<SocialFields[^>]*listing=\{!isBrand\}/);
    // readOnly is the switch-aware hook, not app mode alone.
    expect(src).toContain("const readOnly = useAppHidesPurchases();");
    expect(src).not.toMatch(/useAppMode\b/);
  });
});
