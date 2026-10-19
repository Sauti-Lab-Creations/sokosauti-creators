// Renders the billing page's pure view with mocked rows, one per status
// branch, and checks what a creator would read. No backend, no router.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BillingView, type BillingViewProps } from "../../src/components/billing/BillingView";
import { DowngradeDialog } from "../../src/components/billing/DowngradeDialog";
import type { PremiumRow } from "../../src/components/billing/premium-status";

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

function render(subscription: PremiumRow | null, over: Partial<BillingViewProps> = {}): string {
  // Markup text only: entities decoded, tags dropped.
  return renderToStaticMarkup(<BillingView {...props(subscription, over)} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
}

describe("BillingView", () => {
  it("Free: KES first, Monthly / Yearly · Save 20%, Upgrade on Premium", () => {
    const text = render(null);
    expect(text).toContain("Premium & Billing");
    expect(text).toContain("Current plan Free");
    expect(text).toMatch(/KES\s+USD/);
    expect(text).toContain("Monthly Yearly · Save 20%");
    expect(text).toContain("Upgrade to Premium");
    expect(text).toContain("M-Pesa / Airtel Money and bank transfer payments are one-off");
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
    expect(html).toContain("Your SokoSauti marketplace listing");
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
