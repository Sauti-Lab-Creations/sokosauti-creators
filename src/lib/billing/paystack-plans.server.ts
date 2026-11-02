// Paystack Plans for Premium. A Paystack plan freezes its amount, so the cache
// key includes the price from pricing.ts: a price change creates a new plan
// instead of selling the old amount. Every plan this app creates is named
// "SokoSauti Creators Premium · {Monthly|Yearly} · {CUR}"; SokoSauti routes
// events by that prefix, and this app never claims a plan without it.
// A port of SokoSauti's paystackPlans.ts. See docs/premium-lifecycle.md.

import type { SupabaseClient } from "@supabase/supabase-js";
import { paystackMode, paystackRequest } from "@/lib/paystack.server";
import { isCreatorsPlanName, matchCreatorsPlan, type KnownPlan } from "./fulfill-rules";
import {
  PAYSTACK_INTERVAL,
  PRICING,
  isBilling,
  isCurrency,
  isPlan,
  paystackPlanName,
  type Billing,
  type Currency,
  type Plan,
} from "./pricing";

export { PAYSTACK_INTERVAL, paystackPlanName } from "./pricing";
export type { KnownPlan } from "./fulfill-rules";

const TABLE = "paystack_plans";
const PLAN_COLUMNS = "plan, billing, currency, plan_code, amount_minor";

interface PaystackPlanRow {
  plan: string;
  billing: string;
  currency: string;
  plan_code: string;
  amount_minor: number | string;
}

interface PaystackPlanData {
  id?: number;
  name?: string;
  plan_code?: string;
  amount?: number;
  interval?: string;
  currency?: string;
}

function rowToKnown(row: PaystackPlanRow): KnownPlan | null {
  const amountMinor = Math.round(Number(row.amount_minor));
  if (
    !isPlan(row.plan) ||
    !isBilling(row.billing) ||
    !isCurrency(row.currency) ||
    !Number.isFinite(amountMinor)
  ) {
    return null;
  }
  return { plan: row.plan, billing: row.billing, currency: row.currency, amountMinor };
}

async function selectCached(
  admin: SupabaseClient,
  key: { plan: Plan; billing: Billing; currency: Currency; mode: string; amountMinor: number },
): Promise<PaystackPlanRow | null> {
  const { data, error } = await admin
    .from(TABLE)
    .select(PLAN_COLUMNS)
    .eq("plan", key.plan)
    .eq("billing", key.billing)
    .eq("currency", key.currency)
    .eq("mode", key.mode)
    .eq("amount_minor", key.amountMinor)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as unknown as PaystackPlanRow | null) ?? null;
}

/**
 * The Paystack plan for Premium at today's price, created on first use.
 * Throws `paystack_plan_unavailable` when Paystack refuses (typically a
 * currency the merchant has not enabled for plans); callers fall back to a
 * period that counts down.
 */
export async function getOrCreatePaystackPlan(
  admin: SupabaseClient,
  args: { billing: Billing; currency: Currency; plan?: Plan },
): Promise<{ planCode: string; amountMinor: number }> {
  const plan: Plan = args.plan ?? "premium";
  const mode = paystackMode();
  const amountMinor = PRICING[args.currency][plan][args.billing];
  const key = { plan, billing: args.billing, currency: args.currency, mode, amountMinor };

  const cached = await selectCached(admin, key);
  if (cached) return { planCode: cached.plan_code, amountMinor };

  const name = paystackPlanName(args.billing, args.currency);
  const interval = PAYSTACK_INTERVAL[args.billing];
  const res = await paystackRequest<PaystackPlanData>("/plan", {
    method: "POST",
    body: {
      name,
      interval,
      amount: amountMinor,
      currency: args.currency,
      send_invoices: true,
      send_sms: false,
    },
  });
  const planCode = res.ok ? res.data?.plan_code : undefined;
  if (!planCode) {
    console.warn("paystack plan create refused", {
      billing: args.billing,
      currency: args.currency,
      status: res.status,
      message: res.message,
    });
    throw new Error("paystack_plan_unavailable");
  }

  const { error } = await admin.from(TABLE).insert({
    plan,
    billing: args.billing,
    currency: args.currency,
    mode,
    plan_code: planCode,
    amount_minor: amountMinor,
    interval,
    name,
  });
  if (error) {
    // A concurrent checkout created the same cell first; its plan wins and the
    // one we just made stays unused on Paystack.
    const again = await selectCached(admin, key);
    if (again) return { planCode: again.plan_code, amountMinor };
    throw error;
  }
  return { planCode, amountMinor };
}

/**
 * What a creators Paystack plan code sells, or null when the plan is not one
 * of ours (another product on the shared merchant account, or a SokoSauti
 * plan, even one priced like ours). Cache first; on a miss GET /plan and accept
 * it only through matchCreatorsPlan (name prefix AND a PRICING cell). Throws
 * when Paystack cannot be asked, so a webhook is retried instead of dropped.
 */
export async function findPaystackPlanByCode(
  admin: SupabaseClient,
  planCode: string,
): Promise<KnownPlan | null> {
  const { data, error } = await admin
    .from(TABLE)
    .select(PLAN_COLUMNS)
    .eq("plan_code", planCode)
    .maybeSingle();
  if (error) throw error;
  const cached = data as unknown as PaystackPlanRow | null;
  if (cached) return rowToKnown(cached);

  const res = await paystackRequest<PaystackPlanData>(`/plan/${encodeURIComponent(planCode)}`);
  if (res.status === 404) return null;
  if (!res.ok || !res.data) {
    console.error("[billing] paystack plan lookup failed", res.status, res.message);
    throw new Error("paystack plan lookup failed");
  }
  const known = matchCreatorsPlan(res.data);
  if (!known) {
    if (isCreatorsPlanName(res.data.name)) {
      // Ours by name but not at any price in the table: nothing to grant.
      console.error("paystack plan named as a creators plan sells no known price", {
        planCode,
        name: res.data.name,
        amount: res.data.amount,
        interval: res.data.interval,
        currency: res.data.currency,
      });
    }
    return null;
  }

  const { error: insertErr } = await admin.from(TABLE).insert({
    plan: known.plan,
    billing: known.billing,
    currency: known.currency,
    mode: paystackMode(),
    plan_code: planCode,
    amount_minor: known.amountMinor,
    interval: PAYSTACK_INTERVAL[known.billing],
    name: res.data.name ?? paystackPlanName(known.billing, known.currency),
  });
  if (insertErr) console.warn("paystack plan cache insert skipped", insertErr.message);
  return known;
}

/** Paystack's numeric id for a plan code (the id GET /subscription filters want), or null. */
export async function fetchPaystackPlanId(planCode: string): Promise<number | null> {
  const res = await paystackRequest<{ id?: number }>(`/plan/${encodeURIComponent(planCode)}`);
  const id = res.ok ? res.data?.id : undefined;
  return typeof id === "number" ? id : null;
}
