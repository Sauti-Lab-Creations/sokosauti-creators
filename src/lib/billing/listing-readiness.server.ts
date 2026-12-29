// The directory-profile gate, server side. The one place a creator can start
// Premium calls it before any money moves: Paystack's startPremiumCheckout,
// before the transaction is opened. It is never called after a payment:
// verify, webhooks and fulfilment always honour money that has already moved.
// The rule itself is in listing-readiness.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { accountKind } from "@/lib/account-kind.server";
import { loadLiveSubscription } from "./paystack-subscriptions.server";
import {
  LISTING_PROFILE_SELECT,
  listingGapsMessage,
  premiumStartGaps,
  type ListingGap,
  type ListingProfile,
} from "./listing-readiness";
import { UserFacingError } from "@/lib/userFacingError";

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
  if (error) {
    console.error("[billing] listing profile read failed", error);
    throw new Error("listing profile read failed");
  }
  return (data as ListingProfile | null) ?? null;
}

/**
 * What blocks this account from starting Premium now; empty for a renewal, a complete profile or a
 * brand account (never listed). A failed read throws, so no checkout opens on a guess.
 */
export async function premiumStartGapsFor(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<ListingGap[]> {
  const [row, profile, kind] = await Promise.all([
    loadLiveSubscription(admin, userId),
    readListingProfile(admin, userId),
    accountKind(admin, userId),
  ]);
  return premiumStartGaps(row, profile, now, kind);
}

/** Throws "Complete your directory profile in Settings first: …" when the account may not start Premium. */
export async function assertCanStartPremium(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  const gaps = await premiumStartGapsFor(admin, userId, now);
  if (gaps.length > 0) throw new UserFacingError(listingGapsMessage(gaps), "refused");
}
