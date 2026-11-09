import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowRight, Loader2, Lock, Mail } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { BillingView, PLAN_GRID_ID, type BillingViewProps } from "@/components/billing/BillingView";
import { DowngradeDialog } from "@/components/billing/DowngradeDialog";
import {
  describeCard,
  formatPlanDate,
  rowBilling,
  type DowngradeTarget,
} from "@/components/billing/premium-status";
import { usePremiumBilling } from "@/hooks/usePremiumBilling";
import {
  UNCONFIRMED,
  usePaystackCheckout,
  type VerifiedCheckout,
} from "@/hooks/usePaystackCheckout";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";
import { useBillingCurrency } from "@/lib/billing-currency";
import {
  changePremium,
  premiumManageLink,
  verifyPremiumPayment,
  type ChangeError,
} from "@/lib/billing.functions";
import {
  CANCELLED_TOAST,
  checkCancelledReturn,
  readCheckoutReturn,
} from "@/lib/billing/checkout-return";
import { periodEnd } from "@/lib/billing/plan-lifecycle";
import { YEARLY_ENABLED, type Billing } from "@/lib/billing/pricing";
import { userFacingMessage } from "@/lib/userFacingError";
import { PromoField } from '@/components/billing/PromoField';

type BillingSearch = {
  reference?: string;
  trxref?: string;
  checkout?: string;
  /** The checkout's reference on the hosted page's cancel URL (startPremiumCheckout). */
  cancelled_ref?: string;
  plan?: string;
  billing?: string;
};

// Paystack appends ?trxref=…&reference=… to the callback URL; the router may
// parse an all-digit value as a number, so every value is read back as text.
const text = (v: unknown): string | undefined =>
  typeof v === "string" && v ? v : typeof v === "number" ? String(v) : undefined;

export const Route = createFileRoute("/billing")({
  validateSearch: (s: Record<string, unknown>): BillingSearch => ({
    reference: text(s.reference),
    trxref: text(s.trxref),
    checkout: text(s.checkout),
    cancelled_ref: text(s.cancelled_ref),
    plan: text(s.plan),
    billing: text(s.billing),
  }),
  head: () => ({
    meta: [
      { title: "Premium & Billing · SokoSauti Creators Hub" },
      { name: "description", content: "Your Premium plan, payments and renewals." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Premium & Billing · SokoSauti Creators Hub" },
      { property: "og:description", content: "Your Premium plan, payments and renewals." },
      { property: "og:url", content: "https://creators.sokosauti.com/billing" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/billing" }],
  }),
  component: BillingPage,
});

const CHANGE_ERRORS: Record<ChangeError | "server_error", string> = {
  invalid_input: "That change isn't possible. Please refresh and try again.",
  not_a_downgrade: "That's not a downgrade from your current plan.",
  no_paid_plan: "There's no paid period to schedule a change for.",
  nothing_pending: "There's no scheduled change to undo.",
  paystack_disable_failed:
    "We couldn't update your subscription, so nothing changed. Please try again.",
  server_error: "Something went wrong on our side and nothing changed. Please try again.",
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * What to tell the buyer once Paystack has confirmed a Premium payment. In the
 * Android app under Play Billing (`readOnly`) the page is read-only, so the
 * text names no action to take.
 */
function paymentOutcome(
  verified: VerifiedCheckout | null,
  readOnly = false,
): {
  title: string;
  description: string;
  settled: boolean;
} {
  const sub = verified?.subscription;
  // Only a verify call that did the activation itself describes a settled row:
  // when the webhook got there first the card subscription may still be on its way.
  if (verified?.activated && sub) {
    const end = sub.current_period_end ? formatPlanDate(sub.current_period_end) : null;
    if (sub.auto_renew) {
      const next = sub.paystack_next_payment_date ?? sub.current_period_end;
      const card = sub.paystack_card_last4
        ? ` · ${(sub.paystack_card_brand ?? "Card").replace(/^\w/, (c) => c.toUpperCase())} •••• ${sub.paystack_card_last4}`
        : "";
      return {
        title: "You're on Premium",
        description: `Renews automatically${next ? ` on ${formatPlanDate(next)}` : ""}${card}.${readOnly ? "" : " Cancel any time here."}`,
        settled: true,
      };
    }
    return {
      title: "You're on Premium",
      description: readOnly
        ? `Active until ${end ?? "the end of the period"}.`
        : `Active until ${end ?? "the end of the period"}. Renew here before then to keep it.`,
      settled: true,
    };
  }
  return {
    title: "Payment confirmed",
    description: "Your Premium updates in a moment.",
    settled: false,
  };
}

/** A payment verify didn't apply: final at Paystack, still processing, or the call failed. */
function toastUnconfirmed(verified: VerifiedCheckout | null, error: string | null): void {
  if (verified?.reason === "not_successful") {
    // Paystack's final answer: abandoned, failed or reversed.
    toast("Payment not completed", {
      description: "The payment wasn't confirmed. Nothing was charged.",
    });
  } else if (!verified && error) {
    toast("We couldn't confirm your payment", { description: error });
  } else {
    // 'pending': Paystack is still processing it, and the webhook applies it later.
    toast("Still confirming your payment", {
      description: "Your payment isn't confirmed yet; your plan updates as soon as it is.",
    });
  }
}

function BillingPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const {
    user,
    subscription,
    currencies: enabled,
    listingGaps,
    profileGaps,
    accountKind,
    loaded,
    loading,
    error,
    refresh,
  } = usePremiumBilling();
  const [currency, setCurrency, currencyOptions] = useBillingCurrency(subscription, enabled);
  const [billing, setBilling] = useState<Billing>("monthly");
  const [downgrade, setDowngrade] = useState<DowngradeTarget | null>(null);
  const [changing, setChanging] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [needEmail, setNeedEmail] = useState(false);
  const [billingEmail, setBillingEmail] = useState("");
  const { openCheckout, loading: checkoutLoading } = usePaystackCheckout();
  // The Android app under Play Billing (APP_PURCHASES = "play_billing") shows the status
  // only: no plan change, renewal or checkout. Today the app shows the whole page.
  const readOnly = useAppHidesPurchases();
  const changeFn = useServerFn(changePremium);
  const manageFn = useServerFn(premiumManageLink);
  const verifyFn = useServerFn(verifyPremiumPayment);

  const scrollToPlans = () => {
    window.setTimeout(
      () =>
        document
          .getElementById(PLAN_GRID_ID)
          ?.scrollIntoView({ behavior: "smooth", block: "start" }),
      50,
    );
  };

  // The billing toggle starts on the period the account pays for, so the
  // Premium card reads "Current plan" for a yearly payer.
  const billingInit = useRef(false);
  useEffect(() => {
    if (!loaded || billingInit.current) return;
    billingInit.current = true;
    if (subscription?.plan === "premium" && !search.billing) setBilling(rowBilling(subscription));
  }, [loaded, subscription, search.billing]);

  // Deep links (?plan=premium&billing=yearly): the relation to the current
  // plan decides what happens, so this waits for the row to load.
  const handledPlanParam = useRef(false);
  useEffect(() => {
    if (readOnly) return;
    if (!search.plan && !search.billing) {
      handledPlanParam.current = false;
      return;
    }
    if (handledPlanParam.current || !loaded) return;
    handledPlanParam.current = true;

    const wanted: Billing | null =
      search.billing === "yearly" || search.billing === "monthly" ? search.billing : null;
    if (wanted && (wanted === "monthly" || YEARLY_ENABLED)) setBilling(wanted);
    if (search.plan === "free") {
      scrollToPlans();
    } else if (search.plan === "premium") {
      const target =
        wanted ?? (subscription?.plan === "premium" ? rowBilling(subscription) : "monthly");
      const state = describeCard("premium", subscription, target);
      const action = state.cta?.action;
      scrollToPlans();
      if (action?.kind === "upgrade" && listingGaps.length > 0) {
        // The checkout would be refused: the checklist above says what to add.
        toast("Complete your profile first", {
          description:
            "Creator Premium lists you in the SokoSauti Creator Directory, so it needs a full profile.",
        });
      } else if (action?.kind === "upgrade") {
        // One tap away: the card's button opens Paystack's checkout.
        toast(`Tap "${state.cta?.label}" to continue to checkout.`);
      } else if (action?.kind === "downgrade") {
        setDowngrade({ plan: action.plan, billing: action.billing });
      } else if (state.badge?.label === "Current plan") {
        toast("You're already on Premium.");
      }
    }
    void navigate({
      to: "/billing",
      search: (prev: BillingSearch) => ({ ...prev, plan: undefined, billing: undefined }),
      replace: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, subscription, listingGaps, search.plan, search.billing, readOnly]);

  // Back from Paystack's hosted page (phones and the Android app): verify
  // server-side so Premium applies even when the relayed webhook is late,
  // retrying once before giving up. `?checkout=cancelled` is the hosted page's
  // cancel button (startPremiumCheckout's cancel_action, with the checkout's
  // reference as `cancelled_ref`): cancelling the page does not stop an M-Pesa
  // prompt already approved or a transfer already sent, so that reference is
  // verified once before the page says whether anything was charged.
  const handledReference = useRef(false);
  useEffect(() => {
    const back = readCheckoutReturn(search);
    if (!back) {
      handledReference.current = false;
      return;
    }
    // The verify call needs the session.
    if (handledReference.current || !user) return;
    handledReference.current = true;

    const clear = () =>
      void navigate({
        to: "/billing",
        search: (prev: BillingSearch) => ({
          ...prev,
          reference: undefined,
          trxref: undefined,
          checkout: undefined,
          cancelled_ref: undefined,
        }),
        replace: true,
      });
    if (back.kind === "cancelled") {
      void (async () => {
        const { outcome, verified } = await checkCancelledReturn(back.reference, (reference) =>
          verifyFn({ data: { reference } }),
        );
        refresh();
        if (outcome === "paid") {
          // Paid before the cancel (an approved M-Pesa prompt, a sent transfer).
          const paid = paymentOutcome(verified, readOnly);
          toast.success(paid.title, { description: paid.description });
          if (!paid.settled) window.setTimeout(() => refresh(), 3000);
        } else {
          const { title, description } = CANCELLED_TOAST[outcome];
          toast(title, { description });
          // Still processing at Paystack, or unknown: the webhook applies a
          // payment that completes later, so look again in a few seconds.
          if (outcome === "unconfirmed") window.setTimeout(() => refresh(), 5000);
        }
        clear();
      })();
      return;
    }
    if (back.kind === "received") {
      toast.success("Payment received", { description: "Your Premium updates in a moment." });
      refresh();
      clear();
      return;
    }
    const { reference } = back;

    setConfirming(true);
    void (async () => {
      const verify = async (): Promise<{
        ok: boolean;
        verified: VerifiedCheckout | null;
        error: string | null;
      }> => {
        try {
          const verified = await verifyFn({ data: { reference } });
          return { ok: verified.ok, verified, error: null };
        } catch (e) {
          console.error("[billing] verify after redirect failed", e);
          return { ok: false, verified: null, error: userFacingMessage(e, UNCONFIRMED) };
        }
      };
      let result = await verify();
      // A payment Paystack has closed as not completed won't change in 3 seconds.
      if (!result.ok && result.verified?.reason !== "not_successful") {
        await sleep(3000);
        result = await verify();
      }
      refresh();
      setConfirming(false);
      if (result.ok) {
        const outcome = paymentOutcome(result.verified, readOnly);
        toast.success(outcome.title, { description: outcome.description });
        if (!outcome.settled) window.setTimeout(() => refresh(), 3000);
      } else {
        toastUnconfirmed(result.verified, result.error);
      }
      clear();
    })();
    // refresh is stable; the ref guards re-runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.reference, search.trxref, search.checkout, search.cancelled_ref, user]);

  // Straight to Paystack's checkout, which offers every payment method for
  // the currency. A card Paystack can charge again is subscribed for the next
  // period once the charge is confirmed; anything else counts down and the
  // status card offers Renew.
  const startCheckout = async (chosen: Billing) => {
    const res = await openCheckout({
      billing: chosen,
      currency,
      billingEmail: billingEmail || null,
      onSuccess: (_reference, verified, err) => {
        if (verified?.ok) {
          const outcome = paymentOutcome(verified);
          toast.success(outcome.title, { description: outcome.description });
        } else {
          toastUnconfirmed(verified, err);
        }
        refresh();
        window.setTimeout(() => refresh(), 3000);
      },
    });
    if (res?.kind === "need_email") {
      setNeedEmail(true);
      scrollToPlans();
      toast.message("Add an email for your Paystack receipt, then tap again.");
    } else if (res?.kind === "opened") {
      setNeedEmail(false);
    }
  };

  // The status card's Renew names its period and price (the row's own period:
  // a launch gift renews yearly), so it never follows the plan toggle.
  const handleRenew = (chosen: Billing) => {
    void startCheckout(chosen);
  };

  const handleManageCard = async () => {
    setPortalLoading(true);
    try {
      const res = await manageFn();
      if (!res.ok) throw new Error(res.error);
      // With "noopener" window.open always returns null, so the opener is cut
      // by hand. A blocked popup (common after an await on phones) opens here.
      const win = window.open(res.url, "_blank");
      if (win) win.opener = null;
      else window.location.assign(res.url);
    } catch (e) {
      console.error("[billing] manage link failed", e);
      toast.error("Couldn't open your card settings", {
        description: "Please try again or contact support.",
      });
    } finally {
      setPortalLoading(false);
    }
  };

  type ChangeOk = Extract<Awaited<ReturnType<typeof changeFn>>, { ok: true }>;
  const changePlan = async (
    body: {
      action: "schedule_downgrade" | "cancel_pending";
      plan?: "free" | "premium";
      billing?: Billing;
    },
    done: string | ((data: ChangeOk) => string),
  ) => {
    setChanging(true);
    try {
      const res = await changeFn({ data: body });
      if (!res.ok) {
        toast.error("Couldn't change your plan", {
          description: CHANGE_ERRORS[res.error] ?? CHANGE_ERRORS.server_error,
        });
        return false;
      }
      toast.success(typeof done === "function" ? done(res) : done);
      refresh();
      return true;
    } catch (e) {
      console.error("[billing] change failed", e);
      toast.error("Couldn't change your plan", { description: CHANGE_ERRORS.server_error });
      return false;
    } finally {
      setChanging(false);
    }
  };

  const handleDowngradeConfirm = async () => {
    if (!downgrade) return;
    const target = downgrade;
    const endBefore = subscription ? periodEnd(subscription) : null;
    const ok = await changePlan(
      {
        action: "schedule_downgrade",
        plan: target.plan,
        ...(target.billing ? { billing: target.billing } : {}),
      },
      (data) => {
        const when = data.pending ? formatPlanDate(data.pending.effective_at) : null;
        // Confirmed after the period end (the grace window), the change applies
        // from the next whole hour and can't be undone.
        const now = Date.now();
        const immediate =
          !!data.pending &&
          !!endBefore &&
          endBefore.getTime() <= now &&
          Date.parse(data.pending.effective_at) <= now + 60 * 60 * 1000;
        if (target.plan === "free") {
          if (immediate) return "You've moved to Free.";
          return `Premium ends${when ? ` on ${when}` : " at the period end"}. You can undo this here.`;
        }
        // Without a card to charge, the account lands on Free until the user pays for monthly.
        if (data.pending && !data.pending.autoCharge) {
          if (immediate) return "You've moved to Free. Pay for monthly here to continue.";
          return `Your yearly Premium ends${when ? ` on ${when}` : ""}. Pay for monthly then to continue.`;
        }
        if (immediate) return "Switching to monthly now.";
        return `Switching to monthly${when ? ` on ${when}` : ""}.`;
      },
    );
    if (ok) setDowngrade(null);
  };

  const handleCancelPending = () => {
    void changePlan({ action: "cancel_pending" }, "Your Premium continues.");
  };

  if (loading) {
    return (
      <AppShell>
        <Loader2 className="mx-auto mt-12 h-6 w-6 animate-spin text-primary" />
      </AppShell>
    );
  }

  if (!user) {
    return (
      <AppShell>
        <div className="space-y-5 pt-10 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gradient-primary text-primary-foreground shadow-glow">
            <Lock className="h-7 w-7" />
          </span>
          <h1 className="font-display text-2xl font-bold">Sign in to manage Premium</h1>
          <Link
            to="/auth"
            className="inline-block rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground"
          >
            Sign in / Sign up
          </Link>
        </div>
      </AppShell>
    );
  }

  if (error && !loaded) {
    return (
      <AppShell>
        <div className="space-y-4 pt-10 text-center">
          <p className="text-sm text-muted-foreground">We couldn't load your plan right now.</p>
          <button
            type="button"
            onClick={refresh}
            className="rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground"
          >
            Try again
          </button>
        </div>
      </AppShell>
    );
  }

  const viewProps: BillingViewProps = {
    subscription,
    currency,
    setCurrency,
    currencies: currencyOptions,
    billing,
    setBilling,
    onUpgrade: (b) => void startCheckout(b),
    onDowngrade: (plan, b) => setDowngrade({ plan, billing: b }),
    onCancelPending: handleCancelPending,
    onRenew: handleRenew,
    onManageCard: () => void handleManageCard(),
    busy: { change: changing || checkoutLoading, manage: portalLoading, confirming },
    listingGaps,
    profileGaps,
    accountKind,
    completeProfile:
      profileGaps.length > 0 || listingGaps.length > 0 ? (
        // Photo first: Settings shows it above the profile form.
        <Link
          to="/settings"
          hash={(listingGaps[0] ?? profileGaps[0]).anchor}
          className="flex w-full items-center justify-center gap-1 rounded-full bg-primary py-3 text-sm font-bold text-primary-foreground transition active:scale-[0.98]"
        >
          Complete profile <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      ) : null,
  };

  // The Android app under Play Billing: Premium's status only, read-only, with no plans below it.
  if (readOnly) {
    return (
      <AppShell>
        <div className="space-y-5 pt-1">
          <BillingView {...viewProps} section="status" readOnly />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-5 pt-1">
        <BillingView {...viewProps} section="status" />

        <BillingView
          {...viewProps}
          section="plans"
          notice={
            <>
              {accountKind === 'creator' && <PromoField billing={billing} onApplied={refresh} />}
              {needEmail && <ReceiptEmailField value={billingEmail} onChange={setBillingEmail} />}
            </>
          }
        />

        <p className="pb-2 text-center text-[11px] text-muted-foreground">
          Payments are processed by Paystack. See our{" "}
          <Link to="/terms" className="font-semibold text-primary">
            terms
          </Link>
          .
        </p>
      </div>

      <DowngradeDialog
        target={downgrade}
        subscription={subscription}
        currency={currency}
        busy={changing}
        onOpenChange={(open) => !open && setDowngrade(null)}
        onConfirm={() => void handleDowngradeConfirm()}
        accountKind={accountKind}
      />
    </AppShell>
  );
}

function ReceiptEmailField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1 rounded-2xl bg-surface p-4">
      <label htmlFor="billing-email" className="text-xs font-semibold">
        Email for your Paystack receipt
      </label>
      <div className="flex items-center gap-2 rounded-2xl bg-surface-elevated px-3 focus-within:ring-2 focus-within:ring-primary">
        <Mail className="h-4 w-4 text-muted-foreground" />
        <input
          id="billing-email"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        />
      </div>
      <p className="text-[11px] text-muted-foreground">
        Your account has no email Paystack can use. We'll save this one to your account.
      </p>
    </div>
  );
}
