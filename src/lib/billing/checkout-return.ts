// Coming back from Paystack's hosted checkout (phones, and always in the
// Android app, a Trusted Web Activity): the URLs Paystack is given, and what
// a /billing visit's query says about the return. Pure, so it is tested
// without a browser; the billing page and usePaystackCheckout use it.

/**
 * Where Paystack sends the buyer back to, on this app's own origin so the
 * Android app gets the return in its own tab: the callback always, and the
 * cancel button's URL (`metadata.cancel_action`) when the hosted page
 * replaces this one. The popup closes itself, so it gets none. The server
 * keeps either only on an allowed origin (billing.functions.ts).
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

export type CheckoutReturn =
  /** The hosted page's cancel button: nothing to verify. */
  | { kind: "cancelled" }
  /** Paystack's callback with its reference: verify it server-side. */
  | { kind: "verify"; reference: string }
  /** `checkout=success` without a reference: the webhook applies it. */
  | { kind: "received" };

/** What the /billing query says about a return from Paystack, or null for a plain visit. */
export function readCheckoutReturn(search: {
  reference?: string;
  trxref?: string;
  checkout?: string;
}): CheckoutReturn | null {
  if (search.checkout === "cancelled") return { kind: "cancelled" };
  const reference = search.reference || search.trxref;
  if (reference) return { kind: "verify", reference };
  if (search.checkout === "success") return { kind: "received" };
  return null;
}
