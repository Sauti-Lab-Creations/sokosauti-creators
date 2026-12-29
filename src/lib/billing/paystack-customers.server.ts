// Paystack customers are keyed by email, so one email used in both SokoSauti
// and this app is ONE Paystack customer on the shared merchant account. The
// checkout resolves the customer before the popup opens so that a
// `subscription.create` webhook, which carries no transaction metadata, can
// always be matched to the account. A port of SokoSauti's paystackCustomers.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { paystackRequest } from "@/lib/paystack.server";

const TABLE = "premium_subscriptions";

interface PaystackCustomerData {
  id?: number;
  customer_code?: string;
  email?: string;
}

/** The account's Paystack customer code, creating the customer when needed. */
export async function ensurePaystackCustomer(
  admin: SupabaseClient,
  args: { userId: string; email: string },
): Promise<string> {
  // The lifecycle row must exist before the code can be written to it.
  const { error: rowErr } = await admin.rpc("ensure_premium_row", { _user_id: args.userId });
  if (rowErr) throw rowErr;

  const { data } = await admin
    .from(TABLE)
    .select("paystack_customer_code")
    .eq("user_id", args.userId)
    .eq("environment", "live")
    .maybeSingle();
  const existing = (data as { paystack_customer_code?: string | null } | null)
    ?.paystack_customer_code;
  if (existing) return existing;

  let customerCode: string | undefined;
  const found = await paystackRequest<PaystackCustomerData>(
    `/customer/${encodeURIComponent(args.email)}`,
  );
  if (found.ok && found.data?.customer_code) {
    customerCode = found.data.customer_code;
  } else {
    const created = await paystackRequest<PaystackCustomerData>("/customer", {
      method: "POST",
      body: { email: args.email },
    });
    customerCode = created.ok ? created.data?.customer_code : undefined;
    if (!customerCode) {
      // The provider's answer goes to the log; the error carries a code only.
      console.error("[billing] paystack customer create failed", created.status, created.message);
      throw new Error("paystack_customer_unavailable");
    }
  }

  // An email another creators account used before hands this account that
  // account's customer. Every lookup by customer code copes with the overlap;
  // this is only for the logs. (The same customer may also hold SokoSauti
  // subscriptions; customer-wide calls filter to creators plans for that.)
  const { data: holders } = await admin
    .from(TABLE)
    .select("user_id")
    .eq("paystack_customer_code", customerCode)
    .eq("environment", "live")
    .neq("user_id", args.userId)
    .limit(1);
  if (holders && holders.length) {
    console.warn("paystack customer shared by another account", { customerCode });
  }

  const { error } = await admin
    .from(TABLE)
    .update({ paystack_customer_code: customerCode, updated_at: new Date().toISOString() })
    .eq("user_id", args.userId)
    .eq("environment", "live");
  if (error) throw error;
  return customerCode;
}

/** Paystack's numeric customer id (the subscription list filters by it, not by the code). */
export async function getPaystackCustomerId(customerCode: string): Promise<number | null> {
  const res = await paystackRequest<PaystackCustomerData>(
    `/customer/${encodeURIComponent(customerCode)}`,
  );
  const id = res.ok ? Number(res.data?.id) : NaN;
  return Number.isFinite(id) && id > 0 ? id : null;
}
