// Paystack Subscriptions: the handle a creator's premium_subscriptions row
// keeps for the subscription that bills next, and the operations fulfilment,
// the webhook relay, the billing server functions and account deletion share
// on it. One subscription per account; plan codes, never subscription codes,
// decide whether a previous subscription is superseded.
//
// The merchant account is shared with SokoSauti and Paystack keys customers by
// email, so one customer can hold subscriptions from both apps. Every
// customer-wide call here (findActiveSubscriptions, disableAllActiveSubscriptions)
// keeps only subscriptions on creators plans; it can never disable a SokoSauti
// brand subscription. A port of SokoSauti's paystackSubscriptions.ts.
// See docs/premium-lifecycle.md.

import type { SupabaseClient } from "@supabase/supabase-js";
import { paystackRequest, toPaystackDate } from "@/lib/paystack.server";
import { findPaystackPlanByCode } from "./paystack-plans.server";

const TABLE = "premium_subscriptions";
const SECRETS = "premium_subscription_secrets";

/**
 * The premium_subscriptions row as billing reads it. Read through this type
 * with a cast so the module does not depend on the generated Supabase types.
 */
export interface SubscriptionRow {
  id: string;
  user_id: string;
  plan: string;
  status: string;
  currency: string | null;
  amount_paid: number | string | null;
  started_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  expires_at: string | null;
  cancel_at_period_end: boolean;
  billing_interval: string | null;
  payment_channel: string | null;
  payment_method: string | null;
  auto_renew: boolean | null;
  paystack_customer_code: string | null;
  paystack_subscription_code: string | null;
  paystack_email_token: string | null;
  paystack_plan_code: string | null;
  paystack_next_payment_date: string | null;
  paystack_card_brand: string | null;
  paystack_card_last4: string | null;
  pending_plan: string | null;
  pending_billing: string | null;
  pending_effective_at: string | null;
  pending_requested_at: string | null;
  previous_plan: string | null;
  previous_plan_ended_at: string | null;
  payment_failed_at: string | null;
  /** The Paystack reference of the last activation (retry check). */
  last_payment_reference: string | null;
}

export const SUBSCRIPTION_ROW_COLUMNS = [
  "id",
  "user_id",
  "plan",
  "status",
  "currency",
  "amount_paid",
  "started_at",
  "current_period_start",
  "current_period_end",
  "expires_at",
  "cancel_at_period_end",
  "billing_interval",
  "payment_channel",
  "payment_method",
  "auto_renew",
  "paystack_customer_code",
  "paystack_subscription_code",
  "paystack_email_token",
  "paystack_plan_code",
  "paystack_next_payment_date",
  "paystack_card_brand",
  "paystack_card_last4",
  "pending_plan",
  "pending_billing",
  "pending_effective_at",
  "pending_requested_at",
  "previous_plan",
  "previous_plan_ended_at",
  "payment_failed_at",
  "last_payment_reference",
].join(", ");

/** The live row for a user, read through SubscriptionRow. */
export async function loadLiveSubscription(
  admin: SupabaseClient,
  userId: string,
): Promise<SubscriptionRow | null> {
  const { data, error } = await admin
    .from(TABLE)
    .select(SUBSCRIPTION_ROW_COLUMNS)
    .eq("user_id", userId)
    .eq("environment", "live")
    .maybeSingle();
  if (error) {
    console.error("[billing] live subscription read failed", error);
    throw new Error("live subscription read failed");
  }
  return (data as unknown as SubscriptionRow | null) ?? null;
}

/** The live row whose current subscription is `code`; a retired code's events must not touch the new one. */
export async function rowBySubscriptionCode(
  admin: SupabaseClient,
  code: string,
): Promise<SubscriptionRow | null> {
  const { data, error } = await admin
    .from(TABLE)
    .select(SUBSCRIPTION_ROW_COLUMNS)
    .eq("paystack_subscription_code", code)
    .eq("environment", "live")
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as unknown as SubscriptionRow | null) ?? null;
}

/**
 * Live rows holding a Paystack customer code. Paystack keys customers by
 * email, so when an account changes its email and a new account registers
 * the old one, both end up on the same customer; callers must never pick one
 * of them at random.
 */
export async function rowsByCustomerCode(
  admin: SupabaseClient,
  customerCode: string,
): Promise<SubscriptionRow[]> {
  const { data, error } = await admin
    .from(TABLE)
    .select(SUBSCRIPTION_ROW_COLUMNS)
    .eq("paystack_customer_code", customerCode)
    .eq("environment", "live")
    .limit(3);
  if (error) throw error;
  return (data ?? []) as unknown as SubscriptionRow[];
}

/** Whether another live creators account holds the same customer code. */
export async function customerCodeShared(
  admin: SupabaseClient,
  customerCode: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from(TABLE)
    .select("user_id")
    .eq("paystack_customer_code", customerCode)
    .eq("environment", "live")
    .neq("user_id", userId)
    .limit(1);
  if (error) throw error;
  return !!data && data.length > 0;
}

/**
 * Which of several rows a customer-level Paystack event belongs to: the one
 * whose saved card authorization matches the event's, else the only one with
 * no conflicting saved authorization (its first charge has not been fulfilled
 * yet). Null when it cannot be told apart.
 */
export function chooseRowForAuthorization<T extends { user_id: string }>(
  rows: T[],
  secrets: Map<string, string | null>,
  authorizationCode: string | null,
): T | null {
  if (rows.length === 0) return null;
  if (rows.length === 1) return rows[0] ?? null;
  if (!authorizationCode) return null;
  const matching = rows.filter((r) => secrets.get(r.user_id) === authorizationCode);
  if (matching.length === 1) return matching[0] ?? null;
  if (matching.length > 1) return null;
  const unclaimed = rows.filter((r) => !secrets.get(r.user_id));
  return unclaimed.length === 1 ? (unclaimed[0] ?? null) : null;
}

export async function pickRowByAuthorization(
  admin: SupabaseClient,
  rows: SubscriptionRow[],
  authorizationCode: string | null,
): Promise<SubscriptionRow | null> {
  if (rows.length <= 1) return rows[0] ?? null;
  const { data, error } = await admin
    .from(SECRETS)
    .select("user_id, paystack_authorization_code")
    .in(
      "user_id",
      rows.map((r) => r.user_id),
    )
    .eq("environment", "live");
  if (error) throw error;
  const secrets = new Map<string, string | null>();
  for (const row of (data ?? []) as Array<{
    user_id: string;
    paystack_authorization_code: string | null;
  }>) {
    secrets.set(row.user_id, row.paystack_authorization_code);
  }
  return chooseRowForAuthorization(rows, secrets, authorizationCode);
}

interface PaystackSubscriptionData {
  id?: number;
  status?: string;
  subscription_code?: string;
  email_token?: string | null;
  next_payment_date?: string | null;
  plan?: { id?: number; plan_code?: string; name?: string } | number | null;
  customer?: { id?: number; customer_code?: string } | number | null;
}

export interface ActiveSubscription {
  subscriptionCode: string;
  emailToken: string | null;
  planCode: string | null;
  nextPaymentDate: string | null;
  status: string;
}

/** Statuses under which Paystack may still charge: `attention` is a failed charge awaiting retry. */
const LIVE_STATUSES = new Set(["active", "non-renewing", "attention"]);

/**
 * Paystack's wording when a disable is already done; such answers count as
 * success. Deliberately narrow: any other refusal is checked against the
 * subscription's live status instead of being read from its wording.
 */
export function isAlreadyDisabledMessage(message: string): boolean {
  return /already (been )?(disabled|cancell?ed|completed?)|(is|was) (already )?(inactive|cancell?ed|completed?)|not found|does not exist/i.test(
    message,
  );
}

export interface FetchedSubscription {
  status: string;
  /** Paystack may still charge it (active, non-renewing, attention). */
  live: boolean;
  emailToken: string | null;
  nextPaymentDate: string | null;
  planCode: string | null;
}

/**
 * GET /subscription/{code}. `status: 'not_found'` (not live) when Paystack
 * does not know the code; throws on any other failure so callers can retry.
 */
export async function fetchSubscription(code: string): Promise<FetchedSubscription> {
  const res = await paystackRequest<PaystackSubscriptionData>(
    `/subscription/${encodeURIComponent(code)}`,
  );
  if (res.status === 404 || (!res.ok && isAlreadyDisabledMessage(res.message))) {
    return {
      status: "not_found",
      live: false,
      emailToken: null,
      nextPaymentDate: null,
      planCode: null,
    };
  }
  if (!res.ok || !res.data) {
    console.error("[billing] paystack subscription fetch failed", res.status, res.message);
    throw new Error("paystack subscription fetch failed");
  }
  const status = String(res.data.status ?? "").toLowerCase();
  const plan = res.data.plan && typeof res.data.plan === "object" ? res.data.plan : null;
  return {
    status,
    live: LIVE_STATUSES.has(status),
    emailToken: res.data.email_token ?? null,
    nextPaymentDate: res.data.next_payment_date ?? null,
    planCode: plan?.plan_code ?? null,
  };
}

/** The first whole UTC hour at or after `d` (Paystack schedules debits by the hour). */
export function nextWholeHour(d: Date): Date {
  const out = new Date(d);
  if (out.getUTCMinutes() || out.getUTCSeconds() || out.getUTCMilliseconds()) {
    out.setUTCHours(out.getUTCHours() + 1, 0, 0, 0);
  }
  return out;
}

/**
 * The email token Paystack wants for disable/enable. The published
 * `subscription.create` payload has none, so a row can hold a code without a
 * token; fetching the subscription fills it in (and refreshes the next debit).
 */
export async function ensureEmailToken(
  admin: SupabaseClient,
  row: Pick<SubscriptionRow, "user_id" | "paystack_subscription_code" | "paystack_email_token">,
): Promise<string | null> {
  if (row.paystack_email_token) return row.paystack_email_token;
  const code = row.paystack_subscription_code;
  if (!code) return null;
  const res = await paystackRequest<PaystackSubscriptionData>(
    `/subscription/${encodeURIComponent(code)}`,
  );
  const token = res.ok ? (res.data?.email_token ?? null) : null;
  if (!token) {
    console.warn("paystack subscription fetch gave no email token", {
      code,
      status: res.status,
      message: res.message,
    });
    return null;
  }
  const update: Record<string, unknown> = {
    paystack_email_token: token,
    updated_at: new Date().toISOString(),
  };
  if (res.data?.next_payment_date)
    update["paystack_next_payment_date"] = res.data.next_payment_date;
  const { error } = await admin
    .from(TABLE)
    .update(update)
    .eq("user_id", row.user_id)
    .eq("environment", "live")
    .eq("paystack_subscription_code", code);
  if (error) console.warn("paystack email token persist failed", error.message);
  return token;
}

/**
 * Tells Paystack to stop charging; an already-disabled subscription is a
 * success. Any other refusal is settled by asking Paystack whether the
 * subscription still bills, never by its wording alone.
 */
export async function disableSubscription(
  code: string,
  token: string,
): Promise<{ ok: boolean; message: string }> {
  const res = await paystackRequest("/subscription/disable", {
    method: "POST",
    body: { code, token },
  });
  if (res.ok) return { ok: true, message: res.message };
  if (isAlreadyDisabledMessage(res.message)) return { ok: true, message: res.message };
  try {
    const current = await fetchSubscription(code);
    if (!current.live) return { ok: true, message: `already ${current.status}` };
  } catch (e) {
    console.warn("paystack subscription status check failed", {
      code,
      error: e instanceof Error ? e.message : String(e),
    });
  }
  return { ok: false, message: res.message || `HTTP ${res.status}` };
}

/**
 * Keeps only subscriptions on creators plans. A subscription with no plan
 * code, on a plan that is not ours, or whose plan cannot be looked up right
 * now is left out: this app never touches what it cannot prove is its own.
 */
export async function filterOwnPlans(
  admin: SupabaseClient,
  subs: ActiveSubscription[],
): Promise<ActiveSubscription[]> {
  const ours = new Map<string, boolean>();
  const out: ActiveSubscription[] = [];
  for (const s of subs) {
    if (!s.planCode) continue;
    let known = ours.get(s.planCode);
    if (known === undefined) {
      try {
        known = !!(await findPaystackPlanByCode(admin, s.planCode));
      } catch (e) {
        console.warn("paystack plan ownership check failed; subscription left alone", {
          code: s.subscriptionCode,
          planCode: s.planCode,
          error: e instanceof Error ? e.message : String(e),
        });
        known = false;
      }
      ours.set(s.planCode, known);
    }
    if (known) out.push(s);
  }
  return out;
}

/**
 * Creators-plan subscriptions Paystack may still charge for a customer,
 * optionally on one plan. Both filters are Paystack's numeric ids, not
 * CUS_/PLN_ codes. Always filtered to creators plans (see filterOwnPlans).
 */
export async function findActiveSubscriptions(
  admin: SupabaseClient,
  args: { customerId: number; planId?: number | null },
): Promise<ActiveSubscription[]> {
  const params = new URLSearchParams({ customer: String(args.customerId), perPage: "50" });
  if (args.planId != null) params.set("plan", String(args.planId));
  const res = await paystackRequest<PaystackSubscriptionData[]>(
    `/subscription?${params.toString()}`,
  );
  if (!res.ok || !Array.isArray(res.data)) return [];
  const out: ActiveSubscription[] = [];
  for (const s of res.data) {
    const status = String(s.status ?? "").toLowerCase();
    if (!s.subscription_code || !LIVE_STATUSES.has(status)) continue;
    const plan = s.plan && typeof s.plan === "object" ? s.plan : null;
    out.push({
      subscriptionCode: s.subscription_code,
      emailToken: s.email_token ?? null,
      planCode: plan?.plan_code ?? null,
      nextPaymentDate: s.next_payment_date ?? null,
      status,
    });
  }
  return filterOwnPlans(admin, out);
}

export async function findActiveSubscription(
  admin: SupabaseClient,
  args: { customerId: number; planId?: number | null },
): Promise<ActiveSubscription | null> {
  const all = await findActiveSubscriptions(admin, args);
  return all[0] ?? null;
}

/**
 * Disables every live creators-plan subscription of a customer (optionally
 * one plan); best effort, returns how many failed. Never reaches SokoSauti
 * subscriptions on the same customer.
 */
export async function disableAllActiveSubscriptions(
  admin: SupabaseClient,
  args: { customerId: number; planId?: number | null },
): Promise<{ disabled: number; failed: number }> {
  let disabled = 0;
  let failed = 0;
  for (const s of await findActiveSubscriptions(admin, args)) {
    if (!s.emailToken) {
      failed++;
      continue;
    }
    const r = await disableSubscription(s.subscriptionCode, s.emailToken);
    if (r.ok) disabled++;
    else {
      failed++;
      console.warn("paystack subscription disable failed", {
        code: s.subscriptionCode,
        message: r.message,
      });
    }
  }
  return { disabled, failed };
}

export interface SubscriptionHandle {
  subscriptionCode: string;
  emailToken: string | null;
  nextPaymentDate: string | null;
}

/**
 * Subscribes a saved card to a plan from `startAt` (POST /subscription with a
 * start_date, rounded up to the whole hour Paystack schedules by). Used after
 * a checkout paid with a reusable card, so the next period is charged
 * automatically, and by changePremium for a scheduled billing change. The
 * create response names the plan by numeric id only, so callers keep the plan
 * code they asked for. Null when Paystack refuses (logged).
 */
export async function subscribeCard(args: {
  customerCode: string;
  planCode: string;
  authorizationCode: string;
  startAt: Date;
}): Promise<SubscriptionHandle | null> {
  const res = await paystackRequest<PaystackSubscriptionData>("/subscription", {
    method: "POST",
    body: {
      customer: args.customerCode,
      plan: args.planCode,
      authorization: args.authorizationCode,
      start_date: toPaystackDate(nextWholeHour(args.startAt)),
    },
  });
  if (!res.ok || !res.data?.subscription_code) {
    console.warn("paystack subscribe refused", {
      planCode: args.planCode,
      status: res.status,
      message: res.message,
    });
    return null;
  }
  return {
    subscriptionCode: res.data.subscription_code,
    emailToken: res.data.email_token ?? null,
    nextPaymentDate: res.data.next_payment_date ?? null,
  };
}

/**
 * Whether the subscription an account held before a payment is now for the
 * wrong plan. Plan codes are compared, never subscription codes: a
 * charge.success has no subscription code and subscription.create may already
 * have replaced it. Without a plan code on either side nothing can be told
 * apart, except that a payment with no Paystack plan at all (mobile money)
 * always supersedes whatever card subscription was there.
 */
export function isSupersededSubscription(
  prev: { paystack_subscription_code: string | null; paystack_plan_code: string | null },
  current: { planCode: string | null },
): boolean {
  if (!prev.paystack_subscription_code) return false;
  if (!prev.paystack_plan_code) return current.planCode == null;
  return prev.paystack_plan_code !== current.planCode;
}

/**
 * After an activation: stop the previous subscription when it was for another
 * plan, and clear its handle from the row unless subscription.create has
 * already replaced it. Best effort, logged; the subscription.create handler
 * retries a disable that failed here.
 */
export async function retireSupersededSubscription(
  admin: SupabaseClient,
  prev: {
    userId: string;
    paystack_subscription_code: string | null;
    paystack_email_token: string | null;
    paystack_plan_code: string | null;
  },
  current: { planCode: string | null },
): Promise<void> {
  if (!isSupersededSubscription(prev, current)) return;
  const code = prev.paystack_subscription_code as string;
  try {
    const token = await ensureEmailToken(admin, {
      user_id: prev.userId,
      paystack_subscription_code: code,
      paystack_email_token: prev.paystack_email_token,
    });
    if (!token) {
      console.warn("paystack retire: no email token", { userId: prev.userId, code });
      return;
    }
    const r = await disableSubscription(code, token);
    if (!r.ok) {
      // Keep the handle: subscription.create's newest-wins path retries this.
      console.warn("paystack retire: disable failed", {
        userId: prev.userId,
        code,
        message: r.message,
      });
      return;
    }
    const stamp = new Date().toISOString();
    const { error } = await admin
      .from(TABLE)
      .update({
        paystack_subscription_code: null,
        paystack_email_token: null,
        paystack_next_payment_date: null,
        updated_at: stamp,
      })
      .eq("user_id", prev.userId)
      .eq("environment", "live")
      .eq("paystack_subscription_code", code);
    if (error) console.warn("paystack retire: handle clear failed", error.message);
    // The activation may already have written the new plan's code (a card
    // charge lands before its subscription.create); clear the plan code only
    // while it still names the retired plan, or the stale guard goes blind.
    if (prev.paystack_plan_code) {
      const { error: planErr } = await admin
        .from(TABLE)
        .update({ paystack_plan_code: null, updated_at: stamp })
        .eq("user_id", prev.userId)
        .eq("environment", "live")
        .eq("paystack_plan_code", prev.paystack_plan_code);
      if (planErr) console.warn("paystack retire: plan code clear failed", planErr.message);
    }
  } catch (e) {
    console.warn("paystack retire failed", {
      userId: prev.userId,
      code,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
