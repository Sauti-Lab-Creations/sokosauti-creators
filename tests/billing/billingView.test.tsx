// Renders the billing page's pure view with mocked rows, one per status
// branch, and checks what a creator would read. No backend, no router.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BillingView, type BillingViewProps } from "../../src/components/billing/BillingView";
import { DowngradeDialog } from "../../src/components/billing/DowngradeDialog";
import { ListingReadinessCard } from "../../src/components/billing/ListingReadinessCard";
import { PiPremiumPanel } from "../../src/components/billing/PiPremiumPanel";
import type { PremiumRow } from "../../src/components/billing/premium-status";
import { listingGaps } from "../../src/lib/billing/listing-readiness";

const NOW = "2026-10-19T12:00:00.000Z";
const day = (n: number) => new Date(Date.parse(NOW) + n * 86_400_000).toISOString();
const noop = () => undefined;

function row(over: Partial<PremiumRow> = {}): PremiumRow {
  return {
    id: "row-1",
    user_id: "user-1",
    plan: "premium",
    status: "active",
    billing_interval: "monthly",
    payment_method: "paystack",
    payment_channel: "mobile_money",
    currency: "KES",
    amount_paid: 650,
    started_at: day(-27),
    current_period_start: day(-27),
    current_period_end: day(3),
    expires_at: day(3),
    auto_renew: false,
    cancel_at_period_end: false,
    pending_plan: null,
    pending_billing: null,
    pending_effective_at: null,
    pending_requested_at: null,
    previous_plan: null,
    previous_plan_ended_at: null,
    payment_failed_at: null,
    paystack_customer_code: null,
    paystack_subscription_code: null,
    paystack_plan_code: null,
    paystack_card_brand: null,
    paystack_card_last4: null,
    paystack_next_payment_date: null,
    ...over,
  };
}

/** A launch creator after the backfill: a yearly one-off period. */
const launch = row({
  billing_interval: "yearly",
  payment_method: "promo",
  payment_channel: null,
  currency: null,
  amount_paid: null,
  current_period_end: "2027-10-14T09:00:00.000Z",
  expires_at: "2027-10-14T09:00:00.000Z",
});

const card = {
  payment_channel: "card",
  auto_renew: true,
  current_period_end: day(30),
  expires_at: day(30),
  paystack_customer_code: "CUS_test",
  paystack_subscription_code: "SUB_test",
  paystack_plan_code: "PLN_test",
  paystack_card_brand: "visa",
  paystack_card_last4: "4242",
} satisfies Partial<PremiumRow>;

function props(
  subscription: PremiumRow | null,
  over: Partial<BillingViewProps> = {},
): BillingViewProps {
  return {
    subscription,
    currency: "KES",
    setCurrency: noop,
    currencies: ["KES", "USD"],
    billing: subscription?.billing_interval === "yearly" ? "yearly" : "monthly",
    setBilling: noop,
    onUpgrade: noop,
    onDowngrade: noop,
    onCancelPending: noop,
    onRenew: noop,
    onManageCard: noop,
    onPayWithPi: noop,
    busy: { change: false, manage: false, confirming: false },
    now: NOW,
    ...over,
  };
}

/** Markup text only: entities decoded, tags dropped. */
function toText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
}

function render(subscription: PremiumRow | null, over: Partial<BillingViewProps> = {}): string {
  return toText(renderToStaticMarkup(<BillingView {...props(subscription, over)} />));
}

/** The opening tag of the button whose text starts with `label`. */
function buttonTag(html: string, label: string): string {
  return html.match(new RegExp(`<button[^>]*>${label}`))?.[0] ?? "";
}

describe("BillingView", () => {
  it("Free: KES first, Monthly / Yearly · Save 20%, Upgrade on Premium", () => {
    const text = render(null);
    expect(text).toContain("Premium & Billing");
    expect(text).toContain("Current plan Free");
    expect(text).toMatch(/KES\s+USD/);
    expect(text).toContain("Monthly Yearly · Save 20%");
    expect(text).toContain("Upgrade to Premium");
    expect(text).toContain("M-Pesa / Airtel Money, Apple Pay and bank transfer payments are one-off");
    expect(text).not.toContain("Ad-free");
  });

  it("one-off with 3 days left", () => {
    const text = render(row());
    expect(text).toContain("Monthly · M-Pesa / Airtel Money");
    expect(text).toContain("Active until 22 Oct 2026 · 3 days left");
    expect(text).toContain("Renew · KES 650 / month");
  });

  it("auto-renew", () => {
    const text = render(row(card));
    expect(text).toContain("Renews automatically on 18 Nov 2026 · Visa •••• 4242");
    expect(text).toContain("Manage card");
    expect(text).toContain("Move to Free at period end");
  });

  it("pending Free", () => {
    const text = render(row({ ...card, pending_plan: "free", pending_effective_at: day(30) }));
    expect(text).toContain("Ends on 18 Nov 2026, then Free");
    expect(text).toContain("Keep Premium");
    expect(text).toContain("Scheduled · from 18 Nov 2026");
  });

  it("failed card", () => {
    const text = render(row({ ...card, payment_failed_at: day(-1) }));
    expect(text).toContain(
      "Your last payment failed. Update your card by 18 Nov 2026 to keep Premium.",
    );
    expect(text).toContain("Update card");
  });

  it("ended 2 days ago", () => {
    const text = render(
      row({
        plan: "free",
        billing_interval: null,
        current_period_end: null,
        expires_at: null,
        previous_plan: "premium",
        previous_plan_ended_at: day(-2),
      }),
    );
    expect(text).toContain("Current plan Free");
    expect(text).toContain("Your Premium ended on 17 Oct 2026");
    expect(text).toContain("Renew · KES 650 / month");
  });

  it("promo (a launch creator after the backfill)", () => {
    const text = render(launch);
    expect(text).toContain("Yearly · Launch gift");
    expect(text).toContain("Active until 14 Oct 2027 · 360 days left");
    // Renews yearly like its row, even with the toggle on monthly.
    expect(render(launch, { billing: "monthly" })).toContain("Renew · KES 6,240 / year");
    expect(text).toContain("Your Premium ends on 14 Oct 2027 unless you renew");
    expect(text).toContain("KES 6,240");
  });

  it("Pi: renew with Pi, or by card / M-Pesa", () => {
    const text = render(
      row({ payment_method: "pi_network", payment_channel: "pi", currency: "PI" }),
    );
    expect(text).toContain("Monthly · Pi");
    expect(text).toContain("Renew with Pi · 50 π / month");
    expect(text).toContain("Renew · KES 650 / month");
  });

  it("plan cards: one column, and a long badge wraps instead of overlapping the name", () => {
    const html = renderToStaticMarkup(
      <BillingView
        {...props(
          row({
            ...launch,
            pending_plan: "premium",
            pending_billing: "monthly",
            pending_effective_at: "2027-10-14T09:00:00.000Z",
            cancel_at_period_end: true,
          }),
          { billing: "monthly" },
        )}
      />,
    );
    expect(html).toContain("Scheduled · from 14 Oct 2027");
    expect(html).not.toContain("sm:grid-cols-2");
    const header = html.match(/<div class="([^"]*)"><h3/)?.[1] ?? "";
    expect(header).toContain("flex-wrap");
    const badge = html.match(/<span class="([^"]*)">Scheduled/)?.[1] ?? "";
    expect(badge).not.toContain("shrink-0");
  });

  it("shows the confirming line while a returning payment is verified", () => {
    const text = render(null, { busy: { change: false, manage: false, confirming: true } });
    expect(text).toContain("Confirming your payment…");
  });
});

describe("DowngradeDialog", () => {
  it("dates the move and lists what switches off", () => {
    const html = renderToStaticMarkup(
      <DowngradeDialog
        target={{ plan: "free", billing: null }}
        subscription={row(card)}
        currency="KES"
        busy={false}
        onOpenChange={noop}
        onConfirm={noop}
        now={NOW}
      />,
    );
    expect(html).toContain("Move to Free on 18 Nov 2026");
    expect(html).toContain("Your blue tick");
    expect(html).toContain("Brand collab briefs and the Collabs tab");
    expect(html).toContain("Your booking link");
    expect(html).toContain("Your SokoSauti directory listing");
  });

  it("scrolls inside the screen when the screen is short (a phone on its side)", () => {
    const html = renderToStaticMarkup(
      <DowngradeDialog
        target={{ plan: "premium", billing: "monthly" }}
        subscription={launch}
        currency="KES"
        busy={false}
        onOpenChange={noop}
        onConfirm={noop}
        now={NOW}
      />,
    );
    const dialog = html.match(/<div role="dialog"[^>]*class="([^"]*)"/)?.[1] ?? "";
    expect(dialog).toContain("max-h-[100dvh]");
    expect(dialog).toContain("sm:max-h-[calc(100dvh-2rem)]");
    expect(dialog).toContain("overflow-y-auto");
  });
});

describe("BillingView: a new Premium with an incomplete directory profile", () => {
  // Like the Pi creator that paid without a profile: a name and a short bio.
  const gaps = listingGaps({ display_name: "Test Creator", bio: "Pi pioneer" });
  const link = <a href="/settings#photo">Complete profile</a>;

  it("lists what is missing, links to Settings and holds Upgrade", () => {
    const html = renderToStaticMarkup(
      <BillingView {...props(null, { listingGaps: gaps, completeProfile: link })} />,
    );
    const text = toText(html);
    expect(text).toContain("Complete your profile to go Premium");
    for (const label of [
      "Profile photo",
      "Bio (at least 30 characters)",
      "Niche",
      "Region / country",
      "City",
      "At least one language",
    ]) {
      expect(text).toContain(label);
    }
    expect(text).not.toContain("Display name");
    expect(html).toContain('href="/settings#photo"');
    expect(buttonTag(html, "Upgrade to Premium")).toContain('disabled=""');
    expect(text).toContain("Complete your profile above to upgrade.");
  });

  it("holds the status card's pay-now for a scheduled Premium too", () => {
    const pendingFree = row({
      plan: "free",
      billing_interval: null,
      current_period_end: null,
      expires_at: null,
      pending_plan: "premium",
      pending_billing: "monthly",
      previous_plan: "premium",
      previous_plan_ended_at: day(-30),
    });
    const html = renderToStaticMarkup(
      <BillingView {...props(pendingFree, { listingGaps: gaps })} />,
    );
    expect(buttonTag(html, "Continue on Premium: pay now")).toContain('disabled=""');
  });

  it("shows no checklist and holds nothing when nothing is missing (ready, or a renewal)", () => {
    for (const subscription of [null, row(), row({ ...card })]) {
      const html = renderToStaticMarkup(
        <BillingView {...props(subscription, { listingGaps: [] })} />,
      );
      expect(html).not.toContain("Complete your profile");
      for (const label of ["Upgrade to Premium", "Renew", "Switch to yearly"]) {
        const tag = buttonTag(html, label);
        if (tag) expect(tag).not.toContain('disabled=""');
      }
    }
    expect(renderToStaticMarkup(<ListingReadinessCard gaps={[]} />)).toBe("");
  });
});

describe("BillingView: a renewal whose directory listing is on hold", () => {
  // Like the Premium creator without a photo: payments go through, the listing is not sent.
  const profileGaps = listingGaps({
    display_name: "Test Creator",
    bio: "Fashion and lifestyle creator based in Nairobi.",
    niche: "Fashion",
    region: "Kenya",
    city: "Nairobi",
    languages: ["English"],
  });
  const link = <a href="/settings#photo">Complete profile</a>;

  it("says the listing is on hold, links to Settings and holds no payment button", () => {
    const html = renderToStaticMarkup(
      <BillingView {...props(row(), { listingGaps: [], profileGaps, completeProfile: link })} />,
    );
    const text = toText(html);
    expect(text).toContain("Your directory listing is on hold");
    expect(text).toContain("Your Premium payments aren't affected.");
    expect(text).toContain("Profile photo");
    expect(text).not.toContain("Complete your profile to go Premium");
    expect(text).not.toContain("Complete your profile above to upgrade.");
    expect(html).toContain('href="/settings#photo"');
    for (const label of ["Renew", "Switch to yearly"]) {
      const tag = buttonTag(html, label);
      if (tag) expect(tag).not.toContain('disabled=""');
    }
  });

  it("shows only the start checklist for a new Premium, never both", () => {
    const text = render(null, { listingGaps: profileGaps, profileGaps });
    expect(text).toContain("Complete your profile to go Premium");
    expect(text).not.toContain("Your directory listing is on hold");
  });
});

describe("PiPremiumPanel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("holds the Pi button, with the reason, when the profile is incomplete", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 PiBrowser/1.0" });
    const blocked = renderToStaticMarkup(<PiPremiumPanel onPaid={noop} onUseCard={noop} blocked />);
    expect(buttonTag(blocked, "Pay 50 π")).toContain('disabled=""');
    expect(toText(blocked)).toContain("Complete your profile above to pay with Pi.");

    const open = renderToStaticMarkup(<PiPremiumPanel onPaid={noop} onUseCard={noop} />);
    expect(buttonTag(open, "Pay 50 π")).toMatch(/^<button/);
    expect(buttonTag(open, "Pay 50 π")).not.toContain('disabled=""');
    expect(toText(open)).not.toContain("Complete your profile");
  });
});
