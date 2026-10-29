// Account deletion for creators, and removal of a SokoSauti brand copy. Server-only.
//
// A creator's deletion runs in this order (owner decision, 29 Oct 2026):
//   1. the blocker: refuse (409) while money is held or owed to the creator;
//   2. Paystack: stop every Premium subscription and CONFIRM each one stopped. Fail
//      closed: an unconfirmed stop refuses with 503 and deletes nothing;
//   3. one database call (delete_creator_account_data, migration 0016) deletes the data;
//   4. the auth user is deleted last.
// A failure after step 2 says the subscription was cancelled and the account was not
// deleted, and points to support.
//
// The brand copy (brand.deleted from SokoSauti) runs through removeBrandCopy: its own messages,
// its chat participation and its notifications first, then its auth user. The other party keeps
// every conversation (the same chat rule as a creator, migration 0016).

import type { SupabaseClient } from "@supabase/supabase-js";
import { paystackRequest } from "@/lib/paystack.server";
import {
  customerCodeShared,
  disableSubscription,
  ensureEmailToken,
  fetchSubscription,
} from "@/lib/billing/paystack-subscriptions.server";
import { getPaystackCustomerId } from "@/lib/billing/paystack-customers.server";
import { findPaystackPlanByCode } from "@/lib/billing/paystack-plans.server";
import { brandInternalEmail } from "@/lib/sokosauti-sync.server";

export const SUPPORT_EMAIL = "support@sokosauti.com";

export interface AccountDeletionOutcome {
  /** At least one Premium subscription was confirmed stopped before the failure. */
  subscriptionCancelled: boolean;
  accountDeleted: boolean;
}

const NOTHING_CHANGED: AccountDeletionOutcome = {
  subscriptionCancelled: false,
  accountDeleted: false,
};

/**
 * A refusal or failure of the deletion. `message` is what the person sees (the settings
 * page shows it as is); `status` and `outcome` are for logs and tests.
 */
export class AccountDeletionError extends Error {
  readonly status: 409 | 500 | 503;
  readonly outcome: AccountDeletionOutcome;

  constructor(status: 409 | 500 | 503, message: string, outcome: AccountDeletionOutcome) {
    super(message);
    this.name = "AccountDeletionError";
    this.status = status;
    this.outcome = outcome;
  }
}

/** Paystack statuses under which the subscription will not bill again. */
const STOPPED_STATUSES = new Set(["not_found", "non-renewing", "cancelled", "completed"]);

/** Whether a Paystack status (or "not_found", for a code Paystack no longer knows) is stopped. */
export function billingStopped(status: string): boolean {
  return STOPPED_STATUSES.has(status.toLowerCase());
}

/**
 * Disables one subscription and confirms it from Paystack's own status. The disable
 * call's answer is not trusted on its own. Null when confirmed stopped, else the reason.
 */
async function confirmStopped(code: string, token: string): Promise<string | null> {
  try {
    await disableSubscription(code, token);
  } catch {
    // Checked by the status read below.
  }
  try {
    const current = await fetchSubscription(code);
    return billingStopped(current.status) ? null : `Paystack still shows it as ${current.status}`;
  } catch {
    return "Paystack status could not be read";
  }
}

interface CustomerSubscription {
  subscription_code?: string;
  status?: string;
  email_token?: string | null;
  plan?: { plan_code?: string } | number | null;
}

/**
 * For a row whose subscription code was lost (auto-renew on, no code): every live
 * subscription on the customer must be a SokoSauti plan (left alone) or a creators plan
 * (stopped and confirmed). Anything it cannot place is unconfirmed.
 */
async function stopUnkeyedCustomer(
  admin: SupabaseClient,
  customerCode: string,
): Promise<{ stopped: number; reason: string | null }> {
  const customerId = await getPaystackCustomerId(customerCode);
  if (customerId == null) return { stopped: 0, reason: "Paystack customer not found" };
  const res = await paystackRequest<CustomerSubscription[]>(
    `/subscription?customer=${customerId}&perPage=50`,
  );
  if (!res.ok || !Array.isArray(res.data)) {
    return { stopped: 0, reason: "subscriptions could not be listed" };
  }
  if (res.data.length >= 50) return { stopped: 0, reason: "too many subscriptions to confirm" };

  let stopped = 0;
  for (const sub of res.data) {
    const status = String(sub.status ?? "").toLowerCase();
    if (billingStopped(status)) continue;
    const planCode = sub.plan && typeof sub.plan === "object" ? (sub.plan.plan_code ?? null) : null;
    if (!planCode || !sub.subscription_code) {
      return { stopped, reason: "a live subscription could not be attributed to a plan" };
    }
    const ours = await findPaystackPlanByCode(admin, planCode);
    if (!ours) continue; // a SokoSauti plan on the shared customer: never ours to stop
    if (!sub.email_token) return { stopped, reason: "a creators subscription has no email token" };
    const reason = await confirmStopped(sub.subscription_code, sub.email_token);
    if (reason) return { stopped, reason };
    stopped += 1;
  }
  return { stopped, reason: null };
}

export type BillingStop =
  | { ok: true; subscriptions: number }
  | { ok: false; subscriptions: number; reason: string };

/**
 * Stops every Premium subscription of a creator and confirms each one. `subscriptions`
 * counts the ones confirmed stopped (also when the stop fails part way).
 */
export async function stopCreatorBilling(
  admin: SupabaseClient,
  userId: string,
): Promise<BillingStop> {
  const { data, error } = await admin
    .from("premium_subscriptions")
    .select(
      "user_id, environment, paystack_subscription_code, paystack_email_token, paystack_customer_code, auto_renew",
    )
    .eq("user_id", userId);
  if (error) return { ok: false, subscriptions: 0, reason: "billing rows could not be read" };

  const rows = (data ?? []) as Array<{
    paystack_subscription_code: string | null;
    paystack_email_token: string | null;
    paystack_customer_code: string | null;
    auto_renew: boolean | null;
  }>;
  let stopped = 0;
  for (const row of rows) {
    try {
      if (row.paystack_subscription_code) {
        const token = await ensureEmailToken(admin, {
          user_id: userId,
          paystack_subscription_code: row.paystack_subscription_code,
          paystack_email_token: row.paystack_email_token,
        });
        if (!token)
          return {
            ok: false,
            subscriptions: stopped,
            reason: "no email token for the subscription",
          };
        const reason = await confirmStopped(row.paystack_subscription_code, token);
        if (reason) return { ok: false, subscriptions: stopped, reason };
        stopped += 1;
      } else if (row.auto_renew === true) {
        if (!row.paystack_customer_code) {
          return {
            ok: false,
            subscriptions: stopped,
            reason: "no subscription or customer code to stop",
          };
        }
        if (await customerCodeShared(admin, row.paystack_customer_code, userId)) {
          return {
            ok: false,
            subscriptions: stopped,
            reason: "customer code is shared with another account",
          };
        }
        const customer = await stopUnkeyedCustomer(admin, row.paystack_customer_code);
        stopped += customer.stopped;
        if (customer.reason) return { ok: false, subscriptions: stopped, reason: customer.reason };
      }
    } catch (e) {
      console.warn(
        "[account deletion] Paystack stop failed",
        e instanceof Error ? e.message : "unknown",
      );
      return { ok: false, subscriptions: stopped, reason: "Paystack could not be reached" };
    }
  }
  return { ok: true, subscriptions: stopped };
}

function blockedMessage(b: {
  escrow_funded?: number;
  escrow_release_pending?: number;
  payouts_pending?: number;
}): string {
  const parts: string[] = [];
  const held = (b.escrow_funded ?? 0) + (b.escrow_release_pending ?? 0);
  if (held > 0) {
    parts.push(
      `${held} collaboration payment${held === 1 ? " is" : "s are"} still held or being released`,
    );
  }
  const payouts = b.payouts_pending ?? 0;
  if (payouts > 0) parts.push(`${payouts} payout${payouts === 1 ? " is" : "s are"} still pending`);
  const why = parts.length > 0 ? parts.join(" and ") : "money is held or owed to you";
  return `Your account can't be deleted yet: ${why}. Nothing has been changed. Try again once they are settled, or email ${SUPPORT_EMAIL}.`;
}

function afterCancelMessage(subscriptionCancelled: boolean): string {
  return subscriptionCancelled
    ? `Your Premium subscription was cancelled, but your account was not deleted. Email ${SUPPORT_EMAIL} to finish deleting it.`
    : `Your account was not deleted. Email ${SUPPORT_EMAIL} to finish deleting it.`;
}

/**
 * Deletes a creator's account in the owner's order: blocker, Paystack, one database call,
 * then the auth user. Resolves when the account is gone; otherwise throws an
 * AccountDeletionError, and the message says what changed.
 */
export async function deleteCreatorAccount(admin: SupabaseClient, userId: string): Promise<void> {
  // 1. Money held or owed: refuse, changing nothing.
  const { data: blocker, error: blockerError } = await admin.rpc("creator_deletion_blocker", {
    _user_id: userId,
  });
  if (blockerError || !blocker) {
    throw new AccountDeletionError(
      503,
      "We couldn't check your account right now, so nothing was deleted. Try again in a few minutes.",
      NOTHING_CHANGED,
    );
  }
  const blockerState = blocker as {
    blocked?: boolean;
    escrow_funded?: number;
    escrow_release_pending?: number;
    payouts_pending?: number;
  };
  if (blockerState.blocked) {
    throw new AccountDeletionError(409, blockedMessage(blockerState), NOTHING_CHANGED);
  }

  // 2. Premium billing: every subscription stopped and confirmed, or nothing is deleted.
  const billing = await stopCreatorBilling(admin, userId);
  if (!billing.ok) {
    const stoppedSome = billing.subscriptions > 0;
    console.warn("[account deletion] billing not confirmed", billing.reason);
    throw new AccountDeletionError(
      503,
      stoppedSome
        ? `We couldn't confirm that all of your Premium billing had stopped, so your account was not deleted. Some billing may already have stopped; email ${SUPPORT_EMAIL} so it can be checked.`
        : `We couldn't confirm that your Premium billing had stopped, so your account was not deleted and nothing was removed. Try again in a few minutes. If it keeps happening, email ${SUPPORT_EMAIL}.`,
      { subscriptionCancelled: false, accountDeleted: false },
    );
  }
  const cancelled = billing.subscriptions > 0;

  // 3. The creator's data, in one transaction on the database side.
  const { data: result, error: deleteError } = await admin.rpc("delete_creator_account_data", {
    _user_id: userId,
  });
  const refusal = (result as { reason?: string } | null)?.reason;
  if (deleteError || (result as { ok?: boolean } | null)?.ok !== true) {
    if (refusal === "blocked") {
      // Money appeared between the two checks. The subscriptions are already stopped.
      throw new AccountDeletionError(
        409,
        cancelled
          ? `Your Premium subscription was cancelled, but your account was not deleted, because money is still held or owed to you. Email ${SUPPORT_EMAIL}.`
          : `Your account can't be deleted yet, because money is still held or owed to you. Nothing has been changed. Try again once it is settled.`,
        { subscriptionCancelled: cancelled, accountDeleted: false },
      );
    }
    console.error(
      "[account deletion] data delete failed",
      deleteError?.message ?? refusal ?? "unknown",
    );
    throw new AccountDeletionError(500, afterCancelMessage(cancelled), {
      subscriptionCancelled: cancelled,
      accountDeleted: false,
    });
  }

  // 4. The auth user last.
  const { error: authError } = await admin.auth.admin.deleteUser(userId);
  if (authError) {
    console.error("[account deletion] auth delete failed", authError.message);
    throw new AccountDeletionError(500, afterCancelMessage(cancelled), {
      subscriptionCancelled: cancelled,
      accountDeleted: false,
    });
  }
}

export type BrandCopyRemoval = "removed" | "absent" | "not_brand_account";

function isNotFound(err: { status?: number; message?: string }): boolean {
  return err.status === 404 || /not found/i.test(err.message ?? "");
}

/**
 * Removes the creators-app copy of a SokoSauti brand, for brand.deleted. Its own messages,
 * chat participation and notifications go first (conversations with other people stay), while
 * the brand row still exists, so a retry can find the brand again. The brand's auth user goes
 * last, and the FK cascade removes the brand row with it.
 * Only the brand's own internal auth account is ever deleted.
 */
export async function removeBrandCopy(
  admin: SupabaseClient,
  brandUserId: string,
): Promise<BrandCopyRemoval> {
  const { data: identity, error } = await admin
    .from("brand_identities")
    .select("user_id")
    .eq("sokosauti_brand_user_id", brandUserId)
    .maybeSingle();
  if (error) throw error;
  const userId = (identity as { user_id?: string } | null)?.user_id;
  if (!userId) return "absent";

  const expectedEmail = (await brandInternalEmail(brandUserId)).toLowerCase();
  const got = await admin.auth.admin.getUserById(userId);
  let authExists = false;
  if (got.error) {
    if (!isNotFound(got.error)) throw got.error;
  } else if (got.data?.user) {
    authExists = true;
    if ((got.data.user.email ?? "").toLowerCase() !== expectedEmail) {
      console.error(
        "[brand.deleted] auth user is not the brand's internal account; nothing removed",
      );
      return "not_brand_account";
    }
  }

  const { data: rpc, error: rpcError } = await admin.rpc("delete_brand_copy", { _user_id: userId });
  if (rpcError) throw rpcError;
  if ((rpc as { ok?: boolean } | null)?.ok !== true)
    throw new Error("delete_brand_copy did not confirm");

  if (authExists) {
    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    if (deleteError) throw deleteError;
  }
  return "removed";
}
