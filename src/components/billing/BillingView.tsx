import type { ReactNode } from "react";
import { ArrowRight, Check, Loader2 } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import type { ListingGap } from "@/lib/billing/listing-readiness";
import { cn } from "@/lib/utils";
import {
  PRICING,
  YEARLY_ENABLED,
  type Billing,
  type Currency,
  type PlanKey,
} from "@/lib/billing/pricing";
import {
  describeCard,
  describeStatus,
  money,
  paidWithLabel,
  renewalNote,
  rowBilling,
  type CardAction,
  type PremiumRow,
  type StatusAction,
  type StatusInfo,
} from "./premium-status";
import { ListingReadinessCard } from "./ListingReadinessCard";
import { planCards } from "./copy";
import { appModeStatus } from "@/lib/appModeText";
import type { AccountKind } from "@/lib/account-kind";

export const PLAN_GRID_ID = "plan-grid";

export interface BillingViewProps {
  subscription: PremiumRow | null;
  currency: Currency;
  setCurrency: (currency: Currency) => void;
  currencies: Currency[];
  billing: Billing;
  setBilling: (billing: Billing) => void;
  onUpgrade: (billing: Billing) => void;
  onDowngrade: (plan: PlanKey, billing: Billing | null) => void;
  onCancelPending: () => void;
  /** Paystack checkout for the period the status card's Renew names. */
  onRenew: (billing: Billing) => void;
  onManageCard: () => void;
  busy: { change: boolean; manage: boolean; confirming: boolean };
  /** The page renders the status and the plans as two sections; a preview renders both. */
  section?: "all" | "status" | "plans";
  /** Shown between the controls and the plan cards (the page's receipt-email field). */
  notice?: ReactNode;
  /** ISO timestamp standing in for "now", so previews are stable. */
  now?: string;
  /**
   * What the profile lacks before Premium can start (myPremiumBilling). When
   * any are missing, the status section shows the checklist and every button
   * that would open a checkout is disabled: the server would refuse it.
   */
  listingGaps?: readonly ListingGap[];
  /**
   * What the profile lacks for the directory listing, renewals included
   * (myPremiumBilling). For a renewal it holds no button: the page shows the
   * checklist as "listing on hold", since SokoSauti is sent nothing until the
   * profile is complete.
   */
  profileGaps?: readonly ListingGap[];
  /** The checklist's link to Settings (a router Link on the page). */
  completeProfile?: ReactNode;
  /**
   * Creator or brand (myPremiumBilling): the plan cards list what Premium gives this kind
   * (./copy.ts). Null or missing: only what both kinds get.
   */
  accountKind?: AccountKind | null;
  /**
   * The Android app under Play Billing (`APP_PURCHASES = "play_billing"`,
   * src/lib/appPurchases.ts): the status is read-only, with no button, no
   * checklist for a checkout and no plan cards. The page passes
   * `section="status"`; this view then never shows a way to pay. Today the
   * app takes payments like the web and the page never sets it.
   */
  readOnly?: boolean;
}

/**
 * The billing page without its data: status card, currency and billing
 * controls and the plan cards. Props are plain data and top-level callbacks,
 * so it renders with mock rows and no backend.
 */
export function BillingView(props: BillingViewProps) {
  const { subscription, currency, setCurrency, currencies, billing, setBilling, busy } = props;
  const section = props.section ?? "all";
  const now = props.now ? new Date(props.now) : new Date();
  const readOnly = !!props.readOnly;
  const showStatus = section !== "plans";
  const showPlans = !readOnly && section !== "status";

  const isPremium = subscription?.plan === "premium";
  // The read-only status (the app under Play Billing): its line only, with no action.
  const status: StatusInfo = readOnly
    ? { ...appModeStatus(subscription, now), actions: [] }
    : describeStatus(subscription, now, currency, props.accountKind ?? null);
  const gaps = readOnly ? [] : (props.listingGaps ?? []);
  const blocked = gaps.length > 0;
  /** A renewal with gaps: nothing is held, but the listing is not being sent. */
  const heldGaps = blocked || readOnly ? [] : (props.profileGaps ?? []);

  /** Status actions that open a Paystack checkout, which a new Premium may only do with a complete profile. */
  const opensCheckout = (action: StatusAction) =>
    action.kind === "renew" ||
    action.kind === "payPending" ||
    (action.kind === "updateCard" && !subscription?.paystack_subscription_code);

  const runStatusAction = (action: StatusAction) => {
    switch (action.kind) {
      case "manage":
        return props.onManageCard();
      case "updateCard":
        // Without a subscription on Paystack there is no card to update: pay again instead.
        return subscription?.paystack_subscription_code
          ? props.onManageCard()
          : props.onRenew(rowBilling(subscription));
      case "renew":
        return props.onRenew(action.billing);
      case "cancelPending":
        return props.onCancelPending();
      case "payPending":
        return props.onUpgrade(action.billing);
    }
  };

  const runCardAction = (action: CardAction) => {
    if (action.kind === "upgrade") props.onUpgrade(action.billing);
    else if (action.kind === "downgrade") props.onDowngrade(action.plan, action.billing);
    else props.onCancelPending();
  };

  return (
    <div className="space-y-5">
      {showStatus && (
        <>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">
              Premium &amp; Billing
            </h1>
            <p className="text-sm text-muted-foreground">Your plan and payments in one place.</p>
          </div>

          {busy.confirming && (
            <div role="status" className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3">
              <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
              <p className="text-sm font-semibold">Confirming your payment…</p>
            </div>
          )}

          <section
            aria-label="Current plan"
            className={cn(
              "rounded-2xl p-5",
              isPremium ? "bg-gradient-primary text-primary-foreground shadow-glow" : "bg-surface",
            )}
          >
            <p
              className={cn(
                "text-xs font-semibold uppercase tracking-wider",
                isPremium ? "opacity-80" : "text-muted-foreground",
              )}
            >
              Current plan
            </p>
            <h2 className="mt-1 flex items-center gap-2 font-display text-2xl font-bold">
              {isPremium ? "Premium" : "Free"}
              {isPremium && (
                <VerifiedBadge className="h-6 w-6" kind={props.accountKind ?? undefined} />
              )}
            </h2>
            {isPremium && subscription && (
              <p className="mt-0.5 text-xs font-semibold opacity-80">
                {paidWithLabel(subscription)}
              </p>
            )}
            <p
              className={cn(
                "mt-3 text-sm leading-relaxed",
                status.tone === "warning"
                  ? isPremium
                    ? "rounded-xl bg-black/25 px-3 py-2 font-medium"
                    : "rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-foreground"
                  : isPremium
                    ? "opacity-90"
                    : "text-muted-foreground",
              )}
            >
              {status.line}
            </p>
            {status.actions.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {status.actions.map((action) => {
                  const opensManage =
                    action.kind === "manage" ||
                    (action.kind === "updateCard" && !!subscription?.paystack_subscription_code);
                  return (
                    <button
                      key={`${action.kind}-${action.label}`}
                      type="button"
                      disabled={
                        busy.change ||
                        (busy.manage && opensManage) ||
                        (blocked && opensCheckout(action))
                      }
                      onClick={() => runStatusAction(action)}
                      className={cn(
                        "rounded-full px-4 py-2 text-xs font-bold transition active:scale-[0.98] disabled:opacity-60",
                        isPremium
                          ? action.primary
                            ? "bg-background text-foreground"
                            : "bg-black/25"
                          : action.primary
                            ? "bg-primary text-primary-foreground"
                            : "bg-surface-elevated text-foreground",
                      )}
                    >
                      {busy.manage && opensManage ? "Opening…" : action.label}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {!readOnly && (
            <>
              <ListingReadinessCard gaps={gaps} action={props.completeProfile} />
              <ListingReadinessCard gaps={heldGaps} action={props.completeProfile} variant="held" />
            </>
          )}
        </>
      )}

      {showPlans && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Currency"
              options={currencies}
              value={currency}
              onChange={setCurrency}
              render={(c) => c}
            />
            {YEARLY_ENABLED && (
              <Segmented
                label="Billing period"
                options={["monthly", "yearly"] as Billing[]}
                value={billing}
                onChange={setBilling}
                render={(b) =>
                  b === "monthly" ? (
                    "Monthly"
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      Yearly
                      <span
                        className={cn(
                          "text-[10px] font-bold",
                          billing === "yearly" ? "" : "text-success",
                        )}
                      >
                        · Save 20%
                      </span>
                    </span>
                  )
                }
              />
            )}
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {renewalNote(currency, billing)}
          </p>

          {props.notice}

          {/* One column: the app shell is at most 480px wide on every screen. */}
          <div id={PLAN_GRID_ID} className="grid scroll-mt-24 gap-3">
            {planCards(props.accountKind).map((card) => {
              const state = describeCard(card.key, subscription, billing, now);
              const minor = card.key === "premium" ? PRICING[currency].premium[billing] : 0;
              const isCurrent = state.badge?.label === "Current plan";
              const held = blocked && state.cta?.action?.kind === "upgrade";
              return (
                <article
                  key={card.key}
                  className={cn(
                    "flex flex-col rounded-2xl bg-surface p-5",
                    isCurrent && "ring-2 ring-primary",
                  )}
                >
                  {/* The badge sits beside the name and drops below it when they don't fit. */}
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <h3 className="flex items-center gap-1.5 font-display text-lg font-bold">
                      {card.name}
                      {card.key === "premium" && (
                        <VerifiedBadge className="h-4 w-4" kind={props.accountKind ?? undefined} />
                      )}
                    </h3>
                    {state.badge && (
                      <span className="max-w-full rounded-full bg-primary/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-primary">
                        {state.badge.label}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{card.desc}</p>
                  {state.badge?.sub && (
                    <p className="mt-2 text-[11px] text-muted-foreground">{state.badge.sub}</p>
                  )}

                  <p className="mt-4 flex items-baseline gap-1">
                    <span className="font-display text-3xl font-bold tabular-nums">
                      {money(currency, minor)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {card.key === "free"
                        ? "forever"
                        : billing === "yearly"
                          ? "/ year"
                          : "/ month"}
                    </span>
                  </p>

                  <div className="mt-4 min-h-11">
                    {state.cta ? (
                      <button
                        type="button"
                        disabled={state.cta.disabled || busy.change || held}
                        onClick={() => state.cta?.action && runCardAction(state.cta.action)}
                        className={cn(
                          "inline-flex w-full items-center justify-center gap-1 rounded-full py-3 text-sm font-bold transition active:scale-[0.98] disabled:opacity-60",
                          state.cta.variant === "default"
                            ? "bg-primary text-primary-foreground"
                            : "bg-surface-elevated text-foreground",
                        )}
                      >
                        {state.cta.label}
                        {!state.cta.disabled && !held && (
                          <ArrowRight className="h-4 w-4" aria-hidden />
                        )}
                      </button>
                    ) : state.note ? (
                      <p className="text-xs leading-snug text-muted-foreground">{state.note}</p>
                    ) : null}
                    {held && (
                      <p className="mt-2 text-center text-[11px] text-muted-foreground">
                        Complete your profile above to upgrade.
                      </p>
                    )}
                  </div>

                  <ul className="mt-4 space-y-2">
                    {card.points.map((point) => (
                      <li key={point} className="flex items-start gap-2 text-sm text-foreground/85">
                        <Check
                          className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                          strokeWidth={2.5}
                          aria-hidden
                        />
                        {point}
                      </li>
                    ))}
                  </ul>
                  {card.note && (
                    <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                      {card.note}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  render,
}: {
  label: string;
  options: T[];
  value: T;
  onChange: (value: T) => void;
  render: (value: T) => ReactNode;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-full bg-surface p-1">
      {options.map((option) => {
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option)}
            className={cn(
              "rounded-full px-3 py-1.5 text-xs font-semibold transition",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {render(option)}
          </button>
        );
      })}
    </div>
  );
}
