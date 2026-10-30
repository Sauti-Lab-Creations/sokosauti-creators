// Coming back from Paystack's hosted checkout (phones, and always in the
// Android app, a Trusted Web Activity): the URLs Paystack is given, and what
// a /billing visit's query says about the return. Pure, so it is tested
// without a browser; the billing page, usePaystackCheckout and
// startPremiumCheckout use it.

/**
 * The query key that carries the checkout's reference on the cancel URL.
 * startPremiumCheckout adds it to `metadata.cancel_action` once the reference
 * exists (withCancelledReference), so the cancel return can ask Paystack what
 * happened to that payment. Its own key, not `reference`, so a cancel is never
 * read as Paystack's success callback.
 */
export const CANCELLED_REF_PARAM = "cancelled_ref";

/**
 * Where Paystack sends the buyer back to, on this app's own origin so the
 * Android app gets the return in its own tab: the callback always, and the
 * cancel button's URL (`metadata.cancel_action`) when the hosted page
 * replaces this one. The popup closes itself, so it gets none. The server
 * keeps either only on an allowed origin (billing.functions.ts) and adds the
 * reference to the cancel URL.
 */
export function checkoutReturnUrls(
  origin: string,
  leavesPage: boolean,
): { callback_url: string; cancel_url: string | null } {
  return {
    callback_url: `${origin}/billing?checkout=success`,
    cancel_url: leavesPage ? `${origin}/billing?checkout=cancelled` : null,
  };
}

/** The cancel URL with the checkout's reference under CANCELLED_REF_PARAM. */
export function withCancelledReference(cancelUrl: string, reference: string): string {
  const url = new URL(cancelUrl);
  url.searchParams.set(CANCELLED_REF_PARAM, reference);
  return url.toString();
}

export type CheckoutReturn =
  /**
   * The hosted page's cancel button, with the checkout's reference when the
   * URL carries one. Cancelling the page does not stop an M-Pesa prompt the
   * buyer already approved or a bank transfer already sent, so the page
   * verifies the reference before saying anything was or wasn't charged.
   */
  | { kind: "cancelled"; reference: string | null }
  /** Paystack's callback with its reference: verify it server-side. */
  | { kind: "verify"; reference: string }
  /** `checkout=success` without a reference: the webhook applies it. */
  | { kind: "received" };

/** What the /billing query says about a return from Paystack, or null for a plain visit. */
export function readCheckoutReturn(search: {
  reference?: string;
  trxref?: string;
  checkout?: string;
  cancelled_ref?: string;
}): CheckoutReturn | null {
  if (search.checkout === "cancelled") {
    return {
      kind: "cancelled",
      reference: search.cancelled_ref || search.reference || search.trxref || null,
    };
  }
  const reference = search.reference || search.trxref;
  if (reference) return { kind: "verify", reference };
  if (search.checkout === "success") return { kind: "received" };
  return null;
}

/**
 * What a cancelled return may tell the buyer, from the verify call for its
 * reference (null when there was no reference or the call failed):
 * - "paid": Paystack took the payment after all (an M-Pesa prompt approved,
 *   or a transfer sent, before the cancel); it is applied like a success.
 * - "not_charged": Paystack's final answer that it did not go through
 *   (abandoned, failed or reversed). Only this says nothing was charged.
 * - "unconfirmed": still processing, unknown, or the check failed. Neutral
 *   copy; the webhook applies a payment that completes later.
 */
export type CancelledOutcome = "paid" | "not_charged" | "unconfirmed";

export function cancelledOutcome(
  verified: { ok: boolean; reason: string | null } | null,
): CancelledOutcome {
  if (verified?.ok) return "paid";
  if (verified?.reason === "not_successful") return "not_charged";
  return "unconfirmed";
}

/**
 * A cancelled return's check: verifies its reference once (no call without
 * one) and says what the page may tell the buyer. A failed call is
 * "unconfirmed", never "not_charged".
 */
export async function checkCancelledReturn<V extends { ok: boolean; reason: string | null }>(
  reference: string | null,
  verify: (reference: string) => Promise<V>,
): Promise<{ outcome: CancelledOutcome; verified: V | null }> {
  if (!reference) return { outcome: "unconfirmed", verified: null };
  try {
    const verified = await verify(reference);
    return { outcome: cancelledOutcome(verified), verified };
  } catch (e) {
    console.warn("[billing] verify after cancel failed", e);
    return { outcome: "unconfirmed", verified: null };
  }
}

/**
 * The toast for a cancelled return that took no payment ("paid" uses the
 * page's success outcome). Only "not_charged" says nothing was charged.
 */
export const CANCELLED_TOAST: Record<
  Exclude<CancelledOutcome, "paid">,
  { title: string; description: string }
> = {
  not_charged: { title: "Checkout cancelled", description: "Nothing was charged." },
  unconfirmed: {
    title: "Checkout closed",
    description: "If you approved a payment, your Premium updates in a moment.",
  },
};
