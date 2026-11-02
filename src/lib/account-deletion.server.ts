// Account deletion for creators, and removal of a SokoSauti brand copy. Server-only.
//
// A creator's deletion runs in this order (owner decision, 29 Oct 2026):
//   1. the blocker: refuse (409) while money is held or owed to the creator, by the local
//      escrow mirror and by SokoSauti's own booking list (the relay). Either one unreadable
//      is a 503. Both refusals change nothing;
//   2. Paystack: stop every Premium subscription and CONFIRM each one stopped. Fail
//      closed: an unconfirmed stop refuses with 503 and deletes nothing;
//   3. one database call (delete_creator_account_data, migration 0016) deletes the data;
//   4. the auth user is deleted last;
//   5. SokoSauti's directory is told the creator is gone (best effort, logged).
// A failure after step 2 says the subscription was cancelled and the account was not
// deleted, and points to support. A failure of step 4 says the data was deleted and that
// trying again finishes the deletion.
//
// The brand copy (brand.deleted from SokoSauti) runs through removeBrandCopy: its own messages,
// its chat participation and its notifications first, then its auth user. The other party keeps
// every conversation (the same chat rule as a creator, migration 0016).

import type { SupabaseClient } from "@supabase/supabase-js";
import { UserFacingError } from "@/lib/userFacingError";
import type { Json } from "@/lib/collab.shared";
import { listBookingsForUser } from "@/lib/collab.server";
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
  /** Paystack accepted a cancellation that could not then be confirmed: billing may have stopped. */
  subscriptionMayHaveStopped: boolean;
  /** The creator's data was removed; only the sign-in is left. */
  dataDeleted: boolean;
  accountDeleted: boolean;
}

const NOTHING_CHANGED: AccountDeletionOutcome = {
  subscriptionCancelled: false,
  subscriptionMayHaveStopped: false,
  dataDeleted: false,
  accountDeleted: false,
};

/**
 * A refusal or failure of the deletion. `message` is what the person sees (the settings
 * page shows it as is); `status` and `outcome` are for logs and tests.
 */
export class AccountDeletionError extends UserFacingError {
  readonly status: 409 | 500 | 503;
  readonly outcome: AccountDeletionOutcome;

  constructor(status: 409 | 500 | 503, message: string, outcome: AccountDeletionOutcome) {
    super(message, status === 409 ? "refused" : "unavailable");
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
 * call's answer is not trusted on its own. `reason` is null when confirmed stopped;
 * `mayHaveStopped` is set when Paystack accepted the disable but its status could not
 * then be read, so the subscription may already have stopped.
 */
async function confirmStopped(
  code: string,
  token: string,
): Promise<{ reason: string | null; mayHaveStopped: boolean }> {
  let accepted = false;
  try {
    accepted = (await disableSubscription(code, token)).ok;
  } catch {
    // Checked by the status read below.
  }
  try {
    const current = await fetchSubscription(code);
    return billingStopped(current.status)
      ? { reason: null, mayHaveStopped: false }
      : { reason: `Paystack still shows it as ${current.status}`, mayHaveStopped: false };
  } catch {
    return { reason: "Paystack status could not be read", mayHaveStopped: accepted };
  }
}

interface CustomerSubscription {
  subscription_code?: string;
  status?: string;
  email_token?: string | null;
  plan?: { plan_code?: string } | number | null;
}

/**
 * Every live subscription on the creator's own (unshared) Paystack customer must be a
 * SokoSauti plan (left alone) or a creators plan (stopped and confirmed). This finds a
 * subscription whose code was lost (auto-renew, or a scheduled Premium whose start-dated
 * subscription's handle was not saved) and an older one whose retire failed. Anything it
 * cannot place is unconfirmed.
 */
async function sweepCustomer(
  admin: SupabaseClient,
  customerCode: string,
): Promise<{ stopped: number; reason: string | null; mayHaveStopped: boolean }> {
  const customerId = await getPaystackCustomerId(customerCode);
  if (customerId == null) {
    return { stopped: 0, reason: "Paystack customer not found", mayHaveStopped: false };
  }
  const res = await paystackRequest<CustomerSubscription[]>(
    `/subscription?customer=${customerId}&perPage=50`,
  );
  if (!res.ok || !Array.isArray(res.data)) {
    return { stopped: 0, reason: "subscriptions could not be listed", mayHaveStopped: false };
  }
  if (res.data.length >= 50) {
    return { stopped: 0, reason: "too many subscriptions to confirm", mayHaveStopped: false };
  }

  let stopped = 0;
  try {
    for (const sub of res.data) {
      const status = String(sub.status ?? "").toLowerCase();
      if (billingStopped(status)) continue;
      const planCode =
        sub.plan && typeof sub.plan === "object" ? (sub.plan.plan_code ?? null) : null;
      if (!planCode || !sub.subscription_code) {
        return {
          stopped,
          reason: "a live subscription could not be attributed to a plan",
          mayHaveStopped: false,
        };
      }
      const ours = await findPaystackPlanByCode(admin, planCode);
      if (!ours) continue; // a SokoSauti plan on the shared customer: never ours to stop
      if (!sub.email_token) {
        return {
          stopped,
          reason: "a creators subscription has no email token",
          mayHaveStopped: false,
        };
      }
      const result = await confirmStopped(sub.subscription_code, sub.email_token);
      if (result.reason) return { stopped, ...result };
      stopped += 1;
    }
  } catch (e) {
    // A plan lookup that throws (Paystack 5xx, 429 or a network error) after a confirmed stop:
    // the count is kept, so the person is told that subscription was cancelled.
    console.warn(
      "[account deletion] Paystack sweep failed",
      e instanceof Error ? e.message : "unknown",
    );
    return { stopped, reason: "a subscription's plan could not be checked", mayHaveStopped: false };
  }
  return { stopped, reason: null, mayHaveStopped: false };
}

export type BillingStop =
  | { ok: true; subscriptions: number }
  | { ok: false; subscriptions: number; reason: string; mayHaveStopped: boolean };

/**
 * Stops every Premium subscription of a creator and confirms each one. `subscriptions`
 * counts the ones confirmed stopped (also when the stop fails part way); `mayHaveStopped`
 * says a cancellation Paystack accepted could not be confirmed. Only the live row goes to
 * Paystack (the other billing readers do the same).
 */
export async function stopCreatorBilling(
  admin: SupabaseClient,
  userId: string,
): Promise<BillingStop> {
  const { data, error } = await admin
    .from("premium_subscriptions")
    .select(
      "user_id, environment, paystack_subscription_code, paystack_email_token, paystack_customer_code, auto_renew, pending_plan",
    )
    .eq("user_id", userId)
    .eq("environment", "live");
  if (error) {
    return {
      ok: false,
      subscriptions: 0,
      reason: "billing rows could not be read",
      mayHaveStopped: false,
    };
  }

  const rows = (data ?? []) as Array<{
    paystack_subscription_code: string | null;
    paystack_email_token: string | null;
    paystack_customer_code: string | null;
    auto_renew: boolean | null;
    pending_plan: string | null;
  }>;
  let stopped = 0;
  const refuse = (reason: string, mayHaveStopped = false): BillingStop => ({
    ok: false,
    subscriptions: stopped,
    reason,
    mayHaveStopped,
  });
  for (const row of rows) {
    const code = row.paystack_subscription_code;
    const customer = row.paystack_customer_code;
    // Paystack may charge this row: its own subscription, auto-renew, or a scheduled Premium
    // whose start-dated subscription may exist without a saved code (the same test as
    // replaceFutureSubscription in billing.functions.ts).
    if (!code && row.auto_renew !== true && row.pending_plan !== "premium") continue;
    try {
      // Refusals that need no Paystack call come first, so they stop nothing.
      if (!code && !customer) return refuse("no subscription or customer code to stop");
      if (customer && (await customerCodeShared(admin, customer, userId))) {
        // Another account's subscriptions on the customer could not be told from ours.
        return refuse("customer code is shared with another account");
      }
      if (code) {
        const token = await ensureEmailToken(admin, {
          user_id: userId,
          paystack_subscription_code: code,
          paystack_email_token: row.paystack_email_token,
        });
        if (!token) return refuse("no email token for the subscription");
        const result = await confirmStopped(code, token);
        if (result.reason) return refuse(result.reason, result.mayHaveStopped);
        stopped += 1;
      }
      if (customer) {
        const swept = await sweepCustomer(admin, customer);
        stopped += swept.stopped;
        if (swept.reason) return refuse(swept.reason, swept.mayHaveStopped);
      }
    } catch (e) {
      console.warn(
        "[account deletion] Paystack stop failed",
        e instanceof Error ? e.message : "unknown",
      );
      return refuse("Paystack could not be reached");
    }
  }
  return { ok: true, subscriptions: stopped };
}

interface BlockerCounts {
  escrow_funded: number;
  escrow_release_pending: number;
  payouts_pending: number;
}

// SokoSauti holds the creator's money while the escrow is funded or release_pending (its relay
// and escrow code); after these nothing is held, although `escrow_funded` stays true.
const SETTLED_ESCROW = new Set(["released", "refunded", "cancelled"]);
/** The payout statuses the blocker counts (creator_deletion_blocker, migration 0016). */
const PENDING_PAYOUTS = new Set([
  "awaiting_payout_account",
  "processing",
  "otp_required",
  "failed",
]);

function jsonObject(v: Json | undefined): { [key: string]: Json } | null {
  return v && typeof v === "object" && !Array.isArray(v) ? v : null;
}

function jsonString(v: Json | undefined): string | null {
  return typeof v === "string" && v ? v : null;
}

/**
 * Whether this creators app ever had a listing accepted by SokoSauti: its last accepted
 * listing push is an upsert. Null when the log cannot be read.
 */
async function everListed(admin: SupabaseClient, userId: string): Promise<boolean | null> {
  const { data, error } = await admin
    .from("directory_sync_log")
    .select("event, status_code, sent_at")
    .eq("creator_id", userId)
    .gt("status_code", 199)
    .lt("status_code", 300)
    .order("sent_at", { ascending: false })
    .limit(1);
  if (error) return null;
  return (data as Array<{ event?: string }> | null)?.[0]?.event === "upserted";
}

/**
 * What SokoSauti's own booking list (bookings.list through the relay) says is held or owed
 * to the creator. The local escrow mirror can miss a push, so this is asked as well. Null
 * when the answer is not known. The relay answers creator_not_synced for a creator it has no
 * row for, and every booking there needs that row, so that means no bookings; but SokoSauti
 * also answers it when its read fails, so it is believed only for a creator this app never
 * listed there.
 */
async function relayMoneyHeld(
  admin: SupabaseClient,
  userId: string,
): Promise<BlockerCounts | null> {
  const counts: BlockerCounts = { escrow_funded: 0, escrow_release_pending: 0, payouts_pending: 0 };
  let result: Json;
  try {
    result = await listBookingsForUser(userId);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/: creator_not_synced$/.test(message)) {
      return (await everListed(admin, userId)) === false ? counts : null;
    }
    console.warn("[account deletion] SokoSauti bookings could not be read", message);
    return null;
  }
  const bookings = jsonObject(result)?.bookings;
  if (!Array.isArray(bookings)) return null;
  for (const item of bookings) {
    const b = jsonObject(item);
    if (!b) return null;
    // Flat escrow_* fields as the relay sends them, or a nested escrow object.
    const nested = jsonObject(b.escrow);
    const status =
      jsonString(nested?.status) ??
      jsonString(nested?.escrow_status) ??
      jsonString(b.escrow_status);
    const funded = nested?.escrow_funded === true || b.escrow_funded === true;
    if (status === "release_pending") counts.escrow_release_pending += 1;
    else if (status === "funded" || (funded && !SETTLED_ESCROW.has(status ?? ""))) {
      counts.escrow_funded += 1;
    }
    // bookings.list carries no payout status today; counted when it does.
    const payout =
      jsonString(b.payout_status) ??
      jsonString(nested?.payout_status) ??
      jsonString(jsonObject(b.payout)?.status);
    if (payout && PENDING_PAYOUTS.has(payout)) counts.payouts_pending += 1;
  }
  return counts;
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

/** The data is gone and only the sign-in is left; a second try finishes the deletion. */
function afterDataMessage(subscriptionCancelled: boolean): string {
  return subscriptionCancelled
    ? `Your Premium subscription was cancelled and your creator data was deleted, but your sign-in could not be removed. Delete your account again to finish, or email ${SUPPORT_EMAIL}.`
    : `Your creator data was deleted, but your sign-in could not be removed. Delete your account again to finish, or email ${SUPPORT_EMAIL}.`;
}

const COULD_NOT_CHECK =
  "We couldn't check your account right now, so nothing was deleted. Try again in a few minutes.";

const SUSPENDED_MESSAGE = `This account is suspended, so it can't be deleted in the app. Email ${SUPPORT_EMAIL} about your account and its data.`;

/**
 * Tells SokoSauti's directory that the creator is gone, so the listing does not wait for
 * premium_expires_at. Best effort and bounded like pushPremiumToDirectory: waits at most
 * `waitMs` (the push retries for up to ~13 s), never throws, and a failure is only logged,
 * because the data is already deleted. Its directory_sync_log rows carry no creator_id: the
 * account's rows went with its data, and this push must not write new ones.
 */
async function pushDeletedToDirectory(userId: string, waitMs = 5000): Promise<void> {
  try {
    const { pushToDirectory } = await import("@/lib/directory.server");
    const push = pushToDirectory(userId, "deleted", { logCreatorId: false }).catch((e: unknown) => {
      console.error("[account deletion] directory push failed", e);
      return false;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"waiting">((resolve) => {
      timer = setTimeout(() => resolve("waiting"), waitMs);
    });
    const result = await Promise.race([push, timeout]);
    if (timer) clearTimeout(timer);
    if (result !== true) {
      console.error("[account deletion] SokoSauti directory not confirmed", {
        userId,
        result: result === "waiting" ? "still retrying" : "failed",
      });
    }
  } catch (e) {
    console.error("[account deletion] directory push failed", e);
  }
}

/**
 * Deletes a creator's account in the owner's order: blocker, Paystack, one database call,
 * then the auth user, then SokoSauti's directory. Resolves when the account is gone;
 * otherwise throws an AccountDeletionError, and the message says what changed.
 */
export async function deleteCreatorAccount(admin: SupabaseClient, userId: string): Promise<void> {
  // 0. A suspended account is held for its safety report: deleting it would destroy evidence a
  // moderator still needs (its messages, and files a suspension has not copied yet). Its access
  // token can outlive the suspension by up to an hour, so this is checked here, not only at
  // sign-in. Refuse, changing nothing.
  const { suspendedIdsStrict } = await import("@/lib/reports.server");
  let suspended: Set<string>;
  try {
    suspended = await suspendedIdsStrict(admin, [userId]);
  } catch {
    throw new AccountDeletionError(503, COULD_NOT_CHECK, NOTHING_CHANGED);
  }
  if (suspended.has(userId)) {
    throw new AccountDeletionError(409, SUSPENDED_MESSAGE, NOTHING_CHANGED);
  }

  // 1. Money held or owed: refuse, changing nothing.
  // A thrown call (a dropped connection) is the same refusal as a failed one (C37).
  let blocker: unknown;
  try {
    const answer = await admin.rpc("creator_deletion_blocker", { _user_id: userId });
    if (answer.error) throw answer.error;
    blocker = answer.data;
  } catch (e) {
    console.error("[account deletion] blocker check failed", e);
    throw new AccountDeletionError(503, COULD_NOT_CHECK, NOTHING_CHANGED);
  }
  if (!blocker) {
    throw new AccountDeletionError(503, COULD_NOT_CHECK, NOTHING_CHANGED);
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
  // SokoSauti's own bookings too: the local mirror misses a push that failed to store.
  const held = await relayMoneyHeld(admin, userId);
  if (!held) throw new AccountDeletionError(503, COULD_NOT_CHECK, NOTHING_CHANGED);
  if (held.escrow_funded + held.escrow_release_pending + held.payouts_pending > 0) {
    throw new AccountDeletionError(409, blockedMessage(held), NOTHING_CHANGED);
  }

  // 2. Premium billing: every subscription stopped and confirmed, or nothing is deleted.
  const billing = await stopCreatorBilling(admin, userId);
  if (!billing.ok) {
    const stoppedSome = billing.subscriptions > 0;
    console.warn("[account deletion] billing not confirmed", billing.reason);
    throw new AccountDeletionError(
      503,
      stoppedSome
        ? `Your Premium subscription was cancelled, but we couldn't confirm that all of your Premium billing had stopped, so your account was not deleted and no data was removed. Try again in a few minutes, or email ${SUPPORT_EMAIL} so the rest can be checked.`
        : billing.mayHaveStopped
          ? `Paystack accepted the cancellation of your Premium subscription, but we couldn't confirm it, so it may already have stopped. Your account was not deleted and no data was removed. Try again in a few minutes to finish, or email ${SUPPORT_EMAIL}.`
          : `We couldn't confirm that your Premium billing had stopped, so your account was not deleted and nothing was removed. Try again in a few minutes. If it keeps happening, email ${SUPPORT_EMAIL}.`,
      {
        ...NOTHING_CHANGED,
        subscriptionCancelled: stoppedSome,
        subscriptionMayHaveStopped: billing.mayHaveStopped,
      },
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
        { ...NOTHING_CHANGED, subscriptionCancelled: cancelled },
      );
    }
    console.error(
      "[account deletion] data delete failed",
      deleteError?.message ?? refusal ?? "unknown",
    );
    throw new AccountDeletionError(500, afterCancelMessage(cancelled), {
      ...NOTHING_CHANGED,
      subscriptionCancelled: cancelled,
    });
  }

  // 4. The auth user last.
  const { error: authError } = await admin.auth.admin.deleteUser(userId);

  // 5. The data is gone either way, so the SokoSauti listing goes too.
  await pushDeletedToDirectory(userId);

  if (authError) {
    console.error("[account deletion] auth delete failed", authError.message);
    throw new AccountDeletionError(500, afterDataMessage(cancelled), {
      ...NOTHING_CHANGED,
      subscriptionCancelled: cancelled,
      dataDeleted: true,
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
  const answer = rpc as { ok?: boolean; reason?: string } | null;
  // An overlapping delivery removed the brand row (with its auth user) after the read above.
  if (answer?.ok !== true && answer?.reason === "not_a_brand_copy") return "absent";
  if (answer?.ok !== true) throw new Error("delete_brand_copy did not confirm");

  if (authExists) {
    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    // Not found: an overlapping delivery already deleted it, as the read above allows.
    if (deleteError && !isNotFound(deleteError)) throw deleteError;
  }
  return "removed";
}
