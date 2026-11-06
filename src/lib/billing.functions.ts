// Premium billing server functions: checkout, the browser verify fallback,
// scheduled downgrades, Paystack's manage link and the page's status read.
// A port of SokoSauti's paystack-init-transaction, paystack-verify-topup,
// subscription-change and paystack-manage for the creators plan set
// (Free, Premium). See docs/premium-lifecycle.md.
//
// Server-only modules are imported inside the handlers, as elsewhere in this
// app, so the client bundle only ever sees the RPC stubs.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  METADATA_APP,
  PRICING,
  PURPOSE,
  YEARLY_ENABLED,
  enabledCurrencies,
  isBilling,
  isCurrency,
  premiumReference,
  type Billing,
  type Currency,
  type PlanKey,
} from "@/lib/billing/pricing";
import { CURRENCY_CHANNELS } from "@/lib/billing/payment-methods";
import { withCancelledReference } from "@/lib/billing/checkout-return";
import { isDowngrade, periodEnd } from "@/lib/billing/plan-lifecycle";
import type { AccountKind } from "@/lib/account-kind";
import { listingGapsFor, premiumStartGaps, type ListingGap } from "@/lib/billing/listing-readiness";
import type { SubscriptionRow } from "@/lib/billing/paystack-subscriptions.server";
import { UserFacingError } from "@/lib/userFacingError";

// Moved to plan-lifecycle.ts (pure) so the server and the page share it.
export { renewsPremium } from "@/lib/billing/plan-lifecycle";

const ENV = "live";
const TABLE = "premium_subscriptions";
const SECRETS = "premium_subscription_secrets";

/** Where Paystack's hosted checkout sends the buyer back to. */
const DEFAULT_CALLBACK_URL = "https://creators.sokosauti.com/billing?checkout=success";
/** Where its cancel button sends them (`metadata.cancel_action`). */
const DEFAULT_CANCEL_URL = "https://creators.sokosauti.com/billing?checkout=cancelled";
const ALLOWED_CALLBACK_ORIGINS = [
  "https://creators.sokosauti.com",
  "https://sokosauti-creators.sokosauti.workers.dev", // staging Worker host; P4.7 drops it
];

/**
 * The premium_subscriptions row as the billing page reads it. Secrets (the
 * card authorization, the email token) never leave the server.
 */
export interface PremiumRow {
  id: string;
  user_id: string;
  plan: string;
  status: string;
  billing_interval: string | null;
  payment_method: string | null;
  payment_channel: string | null;
  currency: string | null;
  amount_paid: number | null;
  started_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  expires_at: string | null;
  auto_renew: boolean;
  cancel_at_period_end: boolean;
  pending_plan: string | null;
  pending_billing: string | null;
  pending_effective_at: string | null;
  pending_requested_at: string | null;
  previous_plan: string | null;
  previous_plan_ended_at: string | null;
  payment_failed_at: string | null;
  paystack_customer_code: string | null;
  paystack_subscription_code: string | null;
  paystack_plan_code: string | null;
  paystack_card_brand: string | null;
  paystack_card_last4: string | null;
  paystack_next_payment_date: string | null;
}

const PREMIUM_ROW_COLUMNS = [
  "id",
  "user_id",
  "plan",
  "status",
  "billing_interval",
  "payment_method",
  "payment_channel",
  "currency",
  "amount_paid",
  "started_at",
  "current_period_start",
  "current_period_end",
  "expires_at",
  "auto_renew",
  "cancel_at_period_end",
  "pending_plan",
  "pending_billing",
  "pending_effective_at",
  "pending_requested_at",
  "previous_plan",
  "previous_plan_ended_at",
  "payment_failed_at",
  "paystack_customer_code",
  "paystack_subscription_code",
  "paystack_plan_code",
  "paystack_card_brand",
  "paystack_card_last4",
  "paystack_next_payment_date",
].join(", ");

async function readPremiumRow(db: SupabaseClient, userId: string): Promise<PremiumRow | null> {
  const { data, error } = await db
    .from(TABLE)
    .select(PREMIUM_ROW_COLUMNS)
    .eq("user_id", userId)
    .eq("environment", ENV)
    .maybeSingle();
  if (error) {
    // Logged here; the person reads the plain sentence the server-function boundary gives it.
    console.error("[billing] premium row read failed", error);
    throw new Error("premium row read failed");
  }
  if (!data) return null;
  const row = data as unknown as PremiumRow;
  return { ...row, amount_paid: row.amount_paid == null ? null : Number(row.amount_paid) };
}

async function adminClient(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // The lifecycle tables are newer than some generated types; read untyped.
  return supabaseAdmin as unknown as SupabaseClient;
}

// Paystack needs a receipt address; without one the page asks for it.
function isRealEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return z.string().email().safeParse(email).success;
}

/** The page's callback URL on an allowed origin (the app's own), else the default. */
export function safeCallbackUrl(url: string | null | undefined): string {
  if (!url) return DEFAULT_CALLBACK_URL;
  try {
    const parsed = new URL(url);
    return ALLOWED_CALLBACK_ORIGINS.includes(parsed.origin)
      ? parsed.toString()
      : DEFAULT_CALLBACK_URL;
  } catch {
    return DEFAULT_CALLBACK_URL;
  }
}

/**
 * The hosted checkout's cancel URL, or null when the page asked for none (the
 * popup, which closes itself). Same origin rule as the callback. Without it a
 * buyer who cancels on Paystack's hosted page, in the Android app above all,
 * has no way back but the Back button.
 */
export function safeCancelUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return ALLOWED_CALLBACK_ORIGINS.includes(parsed.origin)
      ? parsed.toString()
      : DEFAULT_CANCEL_URL;
  } catch {
    return DEFAULT_CANCEL_URL;
  }
}

/**
 * `metadata.cancel_action` for a checkout: safeCancelUrl's URL with the
 * checkout's reference added (`cancelled_ref`), or null for the popup. The
 * cancel return verifies that reference, because cancelling Paystack's page
 * does not stop an M-Pesa prompt already approved or a transfer already sent.
 */
export function cancelActionUrl(url: string | null | undefined, reference: string): string | null {
  const safe = safeCancelUrl(url);
  return safe ? withCancelledReference(safe, reference) : null;
}

/**
 * The verify result for a transaction Paystack does not report as 'success':
 * 'not_successful' only when it definitely did not go through, 'pending' for
 * every other status (ongoing, pending, processing, queued, ...).
 */
const FAILED_STATUSES: readonly string[] = ["abandoned", "failed", "reversed"];
export function unsuccessfulReason(
  status: string | null | undefined,
): "not_successful" | "pending" {
  return FAILED_STATUSES.includes((status ?? "").toLowerCase()) ? "not_successful" : "pending";
}

/** The requested currency when checkout may charge in it, else the first enabled one (KES by default). */
function clampCurrency(requested: Currency | undefined): Currency {
  const enabled = enabledCurrencies(process.env.PAYSTACK_ENABLED_CURRENCIES);
  if (requested && enabled.includes(requested)) return requested;
  return enabled[0] ?? "KES";
}

/* ------------------------------------------------------------------ */
/* Checkout                                                            */
/* ------------------------------------------------------------------ */

/**
 * Opens a Paystack checkout for Premium. The checkout carries no Paystack
 * plan, so it offers every channel of the currency; a card Paystack can
 * charge again is subscribed for the next period once the charge is
 * confirmed (fulfillPremiumPayment), anything else counts down.
 */
export const startPremiumCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        billing: z.enum(["monthly", "yearly"]).default("monthly"),
        currency: z.enum(["KES", "USD"]).optional(),
        billing_email: z.string().trim().max(255).optional().nullable(),
        callback_url: z.string().max(500).optional().nullable(),
        cancel_url: z.string().max(500).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { userId, claims } = context;
    // A suspended account (child safety moderation) cannot start a new paid plan.
    {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { refuseIfSuspended } = await import("@/lib/reports.server");
      await refuseIfSuspended(supabaseAdmin as never, userId);
    }
    const billing: Billing = data.billing;
    if (billing === "yearly" && !YEARLY_ENABLED)
      throw new UserFacingError("Yearly billing isn't available yet.", "refused");

    const admin = await adminClient();

    // Gate: Premium lists the creator in the SokoSauti creator directory, so a
    // new Premium needs the listing fields first (listing-readiness.ts). A
    // renewal (Premium now, or ended within the notice window) is never
    // blocked. Checked before the transaction exists, so no money has moved.
    const { assertCanStartPremium } = await import("@/lib/billing/listing-readiness.server");
    await assertCanStartPremium(admin, userId, new Date());

    // A Paystack-usable email: the sign-in email, else one supplied now, else the saved one.
    const authEmail = (claims?.email as string | undefined) ?? null;
    const supplied = data.billing_email?.trim() || null;
    // billing_email is not readable by the authenticated role; read it server-side only.
    const { data: billingRow } = await admin
      .from("profiles")
      .select("billing_email")
      .eq("id", userId)
      .maybeSingle();
    const stored = (billingRow as { billing_email?: string | null } | null)?.billing_email ?? null;

    let email: string | null = null;
    if (isRealEmail(authEmail)) email = authEmail;
    else if (supplied) {
      if (!isRealEmail(supplied))
        throw new UserFacingError("Enter a valid email address to continue.", "invalid");
      email = supplied;
    } else if (isRealEmail(stored)) email = stored;

    if (!email) return { kind: "need_email" as const };

    if (supplied && supplied !== stored) {
      await admin.from("profiles").update({ billing_email: email }).eq("id", userId);
    }

    const currency = clampCurrency(data.currency);
    const amountMinor = PRICING[currency].premium[billing];

    // The customer exists before the popup opens, so a subscription.create
    // event (no transaction metadata) can always be matched to this account.
    // Best effort: the charge itself also carries the customer code.
    try {
      const { ensurePaystackCustomer } = await import("@/lib/billing/paystack-customers.server");
      await ensurePaystackCustomer(admin, { userId, email });
    } catch (e) {
      console.warn(
        "[billing] ensurePaystackCustomer failed before checkout",
        e instanceof Error ? e.message : e,
      );
    }

    const reference = premiumReference(billing, new Date());
    const cancelAction = cancelActionUrl(data.cancel_url, reference);
    const { initializeTransaction } = await import("@/lib/paystack.server");
    let init: { access_code: string; reference: string; authorization_url: string };
    try {
      init = await initializeTransaction({
        email,
        amount_cents: amountMinor,
        currency,
        reference,
        channels: CURRENCY_CHANNELS[currency],
        callback_url: safeCallbackUrl(data.callback_url),
        metadata: {
          app: METADATA_APP,
          purpose: PURPOSE,
          user_id: userId,
          plan: "premium",
          billing,
          currency,
          source: "creators_inline",
          // Paystack's hosted page sends its cancel button here.
          ...(cancelAction ? { cancel_action: cancelAction } : {}),
        },
      });
    } catch (e) {
      console.error("[billing] paystack init failed", e instanceof Error ? e.message : e);
      throw new UserFacingError(
        "Couldn't open Paystack checkout. Please try again.",
        "unavailable",
      );
    }

    return {
      kind: "paid" as const,
      access_code: init.access_code,
      reference: init.reference || reference,
      authorization_url: init.authorization_url,
      amountMinor,
      currency,
      billing,
    };
  });

/* ------------------------------------------------------------------ */
/* Verify (browser fallback when the relayed webhook is late)          */
/* ------------------------------------------------------------------ */

interface VerifyData {
  status?: string;
  reference?: string;
  amount?: number;
  currency?: string;
  metadata?: unknown;
  customer?: unknown;
  channel?: string;
  paid_at?: string;
  authorization?: unknown;
  plan?: unknown;
  /** Verify returns the plan object here; `plan` is its code or id. */
  plan_object?: unknown;
}

export interface VerifyPremiumResult {
  ok: boolean;
  /** 'premium' when this very call applied the payment (the webhook had not yet). */
  activated: PlanKey | null;
  /** True when the webhook got there first; the row may still be mid-flight. */
  alreadyApplied: boolean;
  /**
   * Why nothing was applied: 'not_successful' when Paystack says the payment
   * was abandoned, failed or reversed (nothing was charged); 'pending' for any
   * other status that is not yet 'success'; otherwise fulfilment's reason.
   */
  reason: string | null;
  /** Paystack's transaction status when it is not 'success'. */
  status: string | null;
  subscription: PremiumRow | null;
}

const REJECTED_MESSAGES: Record<string, string> = {
  user_mismatch: "This payment belongs to another account.",
  amount_mismatch:
    "This payment is less than the Premium price, so it wasn't applied. Contact support.",
  currency_mismatch:
    "This payment's currency doesn't match the checkout, so it wasn't applied. Contact support.",
  unsupported_currency: "This payment's currency isn't supported. Contact support.",
  account_suspended:
    "This account is suspended, so the payment wasn't applied. It is recorded and will be refunded. Contact support@sokosauti.com.",
};

export const verifyPremiumPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ reference: z.string().trim().min(8).max(120) }).parse(d),
  )
  .handler(async ({ data, context }): Promise<VerifyPremiumResult> => {
    const { paystackRequest } = await import("@/lib/paystack.server");
    let verify: Awaited<ReturnType<typeof paystackRequest<VerifyData>>>;
    try {
      verify = await paystackRequest<VerifyData>(
        `/transaction/verify/${encodeURIComponent(data.reference)}`,
      );
    } catch (e) {
      // A missing key or a network failure: logged, never named to the person (C23).
      console.error("[billing] paystack verify unreachable", data.reference, e);
      throw new UserFacingError(
        "We couldn't confirm this payment yet. Check back in a few minutes.",
        "unavailable",
      );
    }
    if (!verify.ok || !verify.data) {
      console.warn("[billing] paystack verify failed", {
        reference: data.reference,
        status: verify.status,
        message: verify.message,
      });
      throw new UserFacingError(
        "We couldn't confirm this payment yet. Try again in a moment.",
        "unavailable",
      );
    }
    const tx = verify.data;
    if (tx.status !== "success") {
      return {
        ok: false,
        activated: null,
        alreadyApplied: false,
        reason: unsuccessfulReason(tx.status),
        status: tx.status ?? null,
        subscription: null,
      };
    }

    const admin = await adminClient();
    const { fulfillPremiumPayment } = await import("@/lib/billing/fulfill.server");
    let result: Awaited<ReturnType<typeof fulfillPremiumPayment>>;
    try {
      result = await fulfillPremiumPayment(admin, {
        tx: {
          reference: String(tx.reference ?? data.reference),
          status: tx.status,
          amount: tx.amount,
          currency: tx.currency,
          metadata: tx.metadata,
          customer: tx.customer,
          channel: tx.channel,
          paid_at: tx.paid_at,
          authorization: tx.authorization,
          plan: tx.plan_object ?? tx.plan,
        },
        source: "verify",
        event: "verify",
        expectedUserId: context.userId,
      });
    } catch (e) {
      console.error("[billing] verify fulfilment failed", e);
      throw new UserFacingError(
        "Payment received but not applied yet. It will be retried automatically.",
        "unavailable",
      );
    }

    if (result.outcome === "rejected") {
      console.warn("[billing] verify rejected", {
        reference: data.reference,
        reason: result.reason,
      });
      throw new UserFacingError(
        REJECTED_MESSAGES[result.reason] ?? "This payment couldn't be applied. Contact support.",
        "refused",
      );
    }
    if (result.outcome === "ignored") {
      return {
        ok: false,
        activated: null,
        alreadyApplied: false,
        reason: result.reason,
        status: tx.status,
        subscription: null,
      };
    }

    const fresh = await readPremiumRow(admin, context.userId);
    if (result.outcome === "duplicate") {
      return {
        ok: true,
        activated: null,
        alreadyApplied: true,
        reason: null,
        status: tx.status,
        subscription: fresh,
      };
    }
    return {
      ok: true,
      activated: "premium",
      alreadyApplied: false,
      reason: null,
      status: tx.status,
      subscription: fresh,
    };
  });

/* ------------------------------------------------------------------ */
/* Scheduled changes: Move to Free / yearly → monthly, and Keep        */
/* ------------------------------------------------------------------ */

type Target = { plan: PlanKey; billing: Billing | null };

export type ChangeError =
  | "invalid_input"
  | "no_paid_plan"
  | "not_a_downgrade"
  | "nothing_pending"
  | "paystack_disable_failed";

type ReplaceResult =
  | { ok: true; autoRenew: boolean }
  | { ok: false; error: "paystack_disable_failed"; message: string };

/**
 * Retire the subscription that would bill next and, when the target is
 * Premium and a card is on file, subscribe the card to the target from
 * `startAt`. Nothing is written when Paystack will not confirm the disable:
 * a change Paystack does not know about would keep charging the card. Every
 * customer-wide lookup is limited to creators plans (findActiveSubscriptions),
 * so a SokoSauti brand subscription on the same Paystack customer is never touched.
 */
async function replaceFutureSubscription(
  admin: SupabaseClient,
  row: SubscriptionRow,
  target: Target | null,
  startAt: Date,
): Promise<ReplaceResult> {
  const subs = await import("@/lib/billing/paystack-subscriptions.server");
  if (row.paystack_subscription_code) {
    const token = await subs.ensureEmailToken(admin, row);
    if (!token) return { ok: false, error: "paystack_disable_failed", message: "no email token" };
    const r = await subs.disableSubscription(row.paystack_subscription_code, token);
    if (!r.ok) return { ok: false, error: "paystack_disable_failed", message: r.message };
  } else if (
    // Paystack is expected to charge (auto-renew, or a scheduled Premium
    // target whose start-dated subscription's handle failed to save) but the
    // row has no code: find it by customer, never when another account
    // shares the customer (theirs would go too).
    (row.auto_renew || row.pending_plan === "premium") &&
    row.paystack_customer_code &&
    !(await subs.customerCodeShared(admin, row.paystack_customer_code, row.user_id))
  ) {
    const { getPaystackCustomerId } = await import("@/lib/billing/paystack-customers.server");
    const customerId = await getPaystackCustomerId(row.paystack_customer_code);
    if (customerId) {
      for (const s of await subs.findActiveSubscriptions(admin, { customerId })) {
        if (!s.emailToken) {
          return {
            ok: false,
            error: "paystack_disable_failed",
            message: `no email token for ${s.subscriptionCode}`,
          };
        }
        const r = await subs.disableSubscription(s.subscriptionCode, s.emailToken);
        if (!r.ok) return { ok: false, error: "paystack_disable_failed", message: r.message };
      }
    }
  }

  let handle: {
    paystack_subscription_code: string | null;
    paystack_email_token: string | null;
    paystack_plan_code: string | null;
    paystack_next_payment_date: string | null;
  } = {
    paystack_subscription_code: null,
    paystack_email_token: null,
    paystack_plan_code: null,
    paystack_next_payment_date: null,
  };
  let autoRenew = false;

  const end = periodEnd(row);
  const currency = row.currency?.toUpperCase();
  if (
    target &&
    target.plan === "premium" &&
    end &&
    row.paystack_customer_code &&
    isCurrency(currency)
  ) {
    const { data: secret } = await admin
      .from(SECRETS)
      .select("paystack_authorization_code")
      .eq("user_id", row.user_id)
      .eq("environment", ENV)
      .maybeSingle();
    const authorization = (secret as { paystack_authorization_code?: string | null } | null)
      ?.paystack_authorization_code;
    if (authorization) {
      try {
        // Always the currency the card was charged in, whatever the page shows.
        const { getOrCreatePaystackPlan } = await import("@/lib/billing/paystack-plans.server");
        const { planCode } = await getOrCreatePaystackPlan(admin, {
          billing: target.billing ?? "monthly",
          currency,
        });
        const created = await subs.subscribeCard({
          customerCode: row.paystack_customer_code,
          planCode,
          authorizationCode: authorization,
          startAt,
        });
        if (created) {
          handle = {
            paystack_subscription_code: created.subscriptionCode,
            paystack_email_token: created.emailToken,
            paystack_plan_code: planCode,
            paystack_next_payment_date: created.nextPaymentDate,
          };
          autoRenew = true;
        }
      } catch (e) {
        // The account falls to Free at period end and the page offers to pay then.
        console.warn("[billing] start-dated subscription failed", {
          userId: row.user_id,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }

  // The subscription that failed is retired either way, so its failure is history.
  let write = admin
    .from(TABLE)
    .update({
      ...handle,
      auto_renew: autoRenew,
      payment_failed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", row.user_id)
    .eq("environment", ENV);
  if (!autoRenew) {
    // No new handle of our own: only clear the one we retired. A POST that
    // timed out may still have created a subscription whose subscription.create
    // already wrote its handle; that one must not be wiped.
    write = row.paystack_subscription_code
      ? write.eq("paystack_subscription_code", row.paystack_subscription_code)
      : write.is("paystack_subscription_code", null);
  }
  const { error } = await write;
  if (error) {
    console.error("[billing] auto-renew write failed", error);
    throw new Error("auto-renew write failed");
  }
  return { ok: true, autoRenew };
}

export type ChangePremiumResult =
  | {
      ok: true;
      pending: {
        plan: PlanKey;
        billing: Billing | null;
        effective_at: string;
        autoCharge: boolean;
        currency: string | null;
      } | null;
      autoRenew: boolean | null;
    }
  | { ok: false; error: ChangeError };

export const changePremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        action: z.enum(["schedule_downgrade", "cancel_pending"]),
        plan: z.enum(["free", "premium"]).optional(),
        billing: z.enum(["monthly", "yearly"]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<ChangePremiumResult> => {
    const { userId } = context;
    const admin = await adminClient();
    // A suspended account changes nothing (a change can subscribe the saved card again).
    {
      const { refuseIfSuspended } = await import("@/lib/reports.server");
      await refuseIfSuspended(admin as never, userId);
    }
    const { loadLiveSubscription, nextWholeHour } =
      await import("@/lib/billing/paystack-subscriptions.server");
    const row = await loadLiveSubscription(admin, userId);
    if (!row) return { ok: false, error: "no_paid_plan" };

    const now = new Date();
    const end = periodEnd(row);
    const endsLater = !!end && end.getTime() > now.getTime();
    // The settle job gives auto-renewing rows 7 days past the period end for
    // Paystack's charge; the user can still cancel or undo during that window.
    const inGrace = !endsLater && !!end && row.status === "active" && !!row.auto_renew;
    const changeable = endsLater || inGrace;
    // Inside the grace window the period end has passed and Paystack refuses a
    // start_date in the past: the change then applies from the next whole hour.
    const effectiveAtDate = endsLater ? (end as Date) : nextWholeHour(now);
    const currentBilling: Billing = isBilling(row.billing_interval)
      ? row.billing_interval
      : "monthly";

    if (data.action === "schedule_downgrade") {
      if (!data.plan) return { ok: false, error: "invalid_input" };
      const target: Target =
        data.plan === "free"
          ? { plan: "free", billing: null }
          : { plan: "premium", billing: data.billing ?? "monthly" };

      const paidAndRunning =
        row.plan === "premium" &&
        (row.status === "active" || row.status === "past_due") &&
        changeable;
      if (!paidAndRunning) return { ok: false, error: "no_paid_plan" };
      if (!isDowngrade({ plan: row.plan, billing: currentBilling }, target)) {
        return { ok: false, error: "not_a_downgrade" };
      }

      // The intent goes first so a racing subscription.create sees it.
      const effectiveAt = effectiveAtDate.toISOString();
      const { error: intentErr } = await admin
        .from(TABLE)
        .update({
          pending_plan: target.plan,
          pending_billing: target.billing,
          pending_effective_at: effectiveAt,
          pending_requested_at: now.toISOString(),
          cancel_at_period_end: true,
          updated_at: now.toISOString(),
        })
        .eq("user_id", userId)
        .eq("environment", ENV);
      if (intentErr) {
        console.error("[billing] pending change write failed", intentErr);
        throw new Error("pending change write failed");
      }

      // Paystack would keep charging a plan the page calls cancelled: on any
      // failure, refused or thrown, put the row back as it was.
      const restoreIntent = async () => {
        await admin
          .from(TABLE)
          .update({
            pending_plan: row.pending_plan,
            pending_billing: row.pending_billing,
            pending_effective_at: row.pending_effective_at,
            pending_requested_at: row.pending_requested_at,
            cancel_at_period_end: row.cancel_at_period_end,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", userId)
          .eq("environment", ENV);
      };
      let replaced: ReplaceResult;
      try {
        replaced = await replaceFutureSubscription(admin, row, target, effectiveAtDate);
      } catch (e) {
        await restoreIntent();
        throw e;
      }
      if (!replaced.ok) {
        await restoreIntent();
        console.error("[billing] change: disable failed", { userId, message: replaced.message });
        return { ok: false, error: replaced.error };
      }
      return {
        ok: true,
        pending: {
          plan: target.plan,
          billing: target.billing,
          effective_at: effectiveAt,
          autoCharge: replaced.autoRenew,
          currency: row.currency,
        },
        autoRenew: replaced.autoRenew,
      };
    }

    // cancel_pending: "Keep Premium", also undoing a cancellation made on Paystack's manage page.
    if (!(row.pending_plan || row.cancel_at_period_end) || !changeable || row.plan !== "premium") {
      return { ok: false, error: "nothing_pending" };
    }
    // Only a period paid by card goes back to renewing on the saved card. Any
    // other payer (M-Pesa, bank transfer, the launch gift) keeps Premium to the
    // period end and pays again then, even with an older card on file.
    const keep: Target | null =
      row.payment_channel === "card" ? { plan: "premium", billing: currentBilling } : null;
    const replaced = await replaceFutureSubscription(admin, row, keep, effectiveAtDate);
    if (!replaced.ok) {
      console.error("[billing] change: disable failed", { userId, message: replaced.message });
      return { ok: false, error: replaced.error };
    }
    const { error: clearErr } = await admin
      .from(TABLE)
      .update({
        pending_plan: null,
        pending_billing: null,
        pending_effective_at: null,
        pending_requested_at: null,
        cancel_at_period_end: false,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .eq("environment", ENV);
    if (clearErr) {
      console.error("[billing] pending change clear failed", clearErr);
      throw new Error("pending change clear failed");
    }
    return { ok: true, pending: null, autoRenew: replaced.autoRenew };
  });

/* ------------------------------------------------------------------ */
/* Paystack's manage page (update card / cancel)                       */
/* ------------------------------------------------------------------ */

export const premiumManageLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<
      { ok: true; url: string } | { ok: false; error: "no_subscription" | "paystack_link_failed" }
    > => {
      const admin = await adminClient();
      const { refuseIfSuspended } = await import("@/lib/reports.server");
      await refuseIfSuspended(admin as never, context.userId);
      const { data: row } = await admin
        .from(TABLE)
        .select("paystack_subscription_code")
        .eq("user_id", context.userId)
        .eq("environment", ENV)
        .maybeSingle();
      const code = (row as { paystack_subscription_code?: string | null } | null)
        ?.paystack_subscription_code;
      if (!code) return { ok: false, error: "no_subscription" };

      const { paystackRequest } = await import("@/lib/paystack.server");
      const res = await paystackRequest<{ link?: string }>(
        `/subscription/${encodeURIComponent(code)}/manage/link`,
      );
      if (!res.ok || !res.data?.link) {
        console.error("[billing] paystack manage link failed", {
          status: res.status,
          message: res.message,
        });
        return { ok: false, error: "paystack_link_failed" };
      }
      return { ok: true, url: res.data.link };
    },
  );

/* ------------------------------------------------------------------ */
/* Page status                                                         */
/* ------------------------------------------------------------------ */

export interface PremiumBilling {
  subscription: PremiumRow | null;
  /** Currencies checkout may charge in, KES first. */
  currencies: Currency[];
  prices: typeof PRICING;
  yearlyEnabled: boolean;
  /**
   * What the profile still needs before this account can START Premium (the
   * same rule startPremiumCheckout enforces). Always empty for a renewal:
   * Premium now, or ended within the notice window.
   */
  listingGaps: ListingGap[];
  /**
   * What the profile lacks for the directory listing, Premium or not: while
   * any is missing, pushToDirectory sends SokoSauti nothing, so a renewing
   * creator's listing is not refreshed (it never blocks a payment).
   */
  profileGaps: ListingGap[];
  /**
   * Creator or brand (src/lib/account-kind.server.ts): each sees its own Premium benefits, and a
   * brand has no listing checklist (it is never listed). Null when it couldn't be read: the page
   * then lists only what Premium gives both kinds.
   */
  accountKind: AccountKind | null;
}

/**
 * The account's Premium row, settled first so a period that ended between
 * cron runs reads as ended, plus the prices and currencies the page offers
 * and what the profile lacks for a new Premium.
 */
export const myPremiumBilling = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PremiumBilling> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { error: settleErr } = await db.rpc("settle_my_premium");
    if (settleErr)
      console.warn("[billing] settle_my_premium failed (non-fatal)", settleErr.message);
    const subscription = await readPremiumRow(db, context.userId);
    // The checklist only steers the page; the payment gates enforce the rule
    // themselves, so a failed read shows no checklist rather than no page.
    let listingGaps: ListingGap[] = [];
    let profileGaps: ListingGap[] = [];
    let kind: AccountKind | null = null;
    try {
      const { accountKind } = await import("@/lib/account-kind.server");
      kind = await accountKind(await adminClient(), context.userId);
      const { readListingProfile } = await import("@/lib/billing/listing-readiness.server");
      const profile = await readListingProfile(await adminClient(), context.userId);
      listingGaps = premiumStartGaps(subscription, profile, new Date(), kind);
      profileGaps = listingGapsFor(profile, kind);
    } catch (e) {
      console.warn("[billing] listing profile read failed", e instanceof Error ? e.message : e);
    }
    return {
      accountKind: kind,
      subscription,
      currencies: enabledCurrencies(process.env.PAYSTACK_ENABLED_CURRENCIES),
      prices: PRICING,
      yearlyEnabled: YEARLY_ENABLED,
      listingGaps,
      profileGaps,
    };
  });
