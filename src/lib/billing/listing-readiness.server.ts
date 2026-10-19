// The marketplace-profile gate, server side. Both places a creator can start
// Premium before any money moves call it: Paystack's startPremiumCheckout
// (before the transaction is opened) and Pi's approvePiPremium (before the
// payment is approved, so nothing is signed on chain). It is never called
// after a payment: verify, webhooks, fulfilment, Pi completion and Pi's
// incomplete-payment recovery always honour money that has already moved.
// The rule itself is in listing-readiness.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PiPaymentDTO } from "@/lib/pi-payments.server";
import { loadLiveSubscription } from "./paystack-subscriptions.server";
import {
  LISTING_PROFILE_SELECT,
  listingGapsMessage,
  premiumStartGaps,
  type ListingGap,
  type ListingProfile,
} from "./listing-readiness";

/** The listing fields of a creator's profile, read with the admin client (never from the request). */
export async function readListingProfile(
  admin: SupabaseClient,
  userId: string,
): Promise<ListingProfile | null> {
  const { data, error } = await admin
    .from("profiles")
    .select(LISTING_PROFILE_SELECT)
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as ListingProfile | null) ?? null;
}

/** What blocks this account from starting Premium now; empty for a renewal or a complete profile. */
export async function premiumStartGapsFor(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<ListingGap[]> {
  const [row, profile] = await Promise.all([
    loadLiveSubscription(admin, userId),
    readListingProfile(admin, userId),
  ]);
  return premiumStartGaps(row, profile, now);
}

/** Throws "Complete your marketplace profile in Settings first: …" when the account may not start Premium. */
export async function assertCanStartPremium(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  const gaps = await premiumStartGapsFor(admin, userId, now);
  if (gaps.length > 0) throw new Error(listingGapsMessage(gaps));
}

/**
 * The Pi gate, run by approvePiPremium before it approves the payment (the
 * pioneer signs only after approval, so no Pi has moved). Only a payment
 * nobody has approved yet and with no transaction is refused, and it is
 * cancelled at Pi (best effort) so it does not linger in the Pi Browser:
 * anything further along may already carry the pioneer's Pi and must be
 * honoured.
 */
export async function gatePiApproval(
  admin: SupabaseClient,
  args: {
    userId: string;
    payment: Pick<PiPaymentDTO, "identifier" | "status" | "transaction">;
    cancel: (paymentId: string) => Promise<unknown>;
    now?: Date;
  },
): Promise<void> {
  const { payment } = args;
  if (payment.status?.developer_approved || payment.transaction) return;
  const gaps = await premiumStartGapsFor(admin, args.userId, args.now ?? new Date());
  if (gaps.length === 0) return;
  try {
    await args.cancel(payment.identifier);
  } catch (e) {
    console.warn("[pi] cancel after profile gate failed", e instanceof Error ? e.message : e);
  }
  throw new Error(listingGapsMessage(gaps));
}
