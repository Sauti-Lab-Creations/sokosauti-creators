// Coming back from Paystack's hosted checkout, which phones and the Android
// app (a Trusted Web Activity) always use: the URLs Paystack is given and
// how /billing reads its query (src/lib/billing/checkout-return.ts), what a
// cancel may say, and which browsers get the hosted page (usePaystackCheckout).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CANCELLED_REF_PARAM,
  CANCELLED_TOAST,
  cancelledOutcome,
  checkCancelledReturn,
  checkoutReturnUrls,
  readCheckoutReturn,
  withCancelledReference,
} from "../../src/lib/billing/checkout-return";
import { shouldUseHostedCheckout } from "../../src/hooks/usePaystackCheckout";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("checkoutReturnUrls", () => {
  it("returns to /billing on the page's own origin, with a cancel URL for the hosted page", () => {
    expect(checkoutReturnUrls("https://creators.sokosauti.com", true)).toEqual({
      callback_url: "https://creators.sokosauti.com/billing?checkout=success",
      cancel_url: "https://creators.sokosauti.com/billing?checkout=cancelled",
    });
  });

  it("gives the popup no cancel URL (it closes itself)", () => {
    expect(checkoutReturnUrls("https://creators.sokosauti.com", false)).toEqual({
      callback_url: "https://creators.sokosauti.com/billing?checkout=success",
      cancel_url: null,
    });
  });
});

describe("readCheckoutReturn", () => {
  it("is null for a plain visit", () => {
    expect(readCheckoutReturn({})).toBeNull();
    expect(readCheckoutReturn({ checkout: "other" })).toBeNull();
  });

  it("verifies Paystack's callback by its reference (or trxref)", () => {
    expect(
      readCheckoutReturn({ checkout: "success", reference: "SSC-1", trxref: "SSC-1" }),
    ).toEqual({ kind: "verify", reference: "SSC-1" });
    expect(readCheckoutReturn({ trxref: "SSC-2" })).toEqual({ kind: "verify", reference: "SSC-2" });
  });

  it("reads checkout=success without a reference as received", () => {
    expect(readCheckoutReturn({ checkout: "success" })).toEqual({ kind: "received" });
  });

  it("reads the cancel button's return as cancelled, with the checkout's reference to verify", () => {
    // startPremiumCheckout puts the reference on the cancel URL as cancelled_ref.
    expect(
      readCheckoutReturn({ checkout: "cancelled", cancelled_ref: "SSC-PREMIUM-MONTHLY-1" }),
    ).toEqual({ kind: "cancelled", reference: "SSC-PREMIUM-MONTHLY-1" });
    // Never read as Paystack's success callback, even if a reference rides along.
    expect(readCheckoutReturn({ checkout: "cancelled", reference: "SSC-3" })).toEqual({
      kind: "cancelled",
      reference: "SSC-3",
    });
    expect(
      readCheckoutReturn({ checkout: "cancelled", cancelled_ref: "SSC-4", reference: "SSC-5" }),
    ).toEqual({ kind: "cancelled", reference: "SSC-4" });
  });

  it("reads a cancel URL without a reference (an older checkout) as cancelled, unverified", () => {
    expect(readCheckoutReturn({ checkout: "cancelled" })).toEqual({
      kind: "cancelled",
      reference: null,
    });
    expect(readCheckoutReturn({ checkout: "cancelled", cancelled_ref: "" })).toEqual({
      kind: "cancelled",
      reference: null,
    });
  });

  it("round-trips the cancel URL the server builds", () => {
    const url = new URL(
      withCancelledReference(
        checkoutReturnUrls("https://creators.sokosauti.com", true).cancel_url!,
        "SSC-PREMIUM-MONTHLY-20261030-ABC",
      ),
    );
    expect(url.pathname).toBe("/billing");
    const search = Object.fromEntries(url.searchParams);
    expect(search).toEqual({
      checkout: "cancelled",
      cancelled_ref: "SSC-PREMIUM-MONTHLY-20261030-ABC",
    });
    expect(readCheckoutReturn(search)).toEqual({
      kind: "cancelled",
      reference: "SSC-PREMIUM-MONTHLY-20261030-ABC",
    });
  });
});

describe("withCancelledReference", () => {
  it("adds the reference under its own key, keeping the rest of the URL", () => {
    expect(CANCELLED_REF_PARAM).toBe("cancelled_ref");
    expect(
      withCancelledReference("https://creators.sokosauti.com/billing?checkout=cancelled", "SSC-1"),
    ).toBe("https://creators.sokosauti.com/billing?checkout=cancelled&cancelled_ref=SSC-1");
    // Replaces, never duplicates, and encodes what needs it.
    expect(
      withCancelledReference(
        "https://creators.sokosauti.com/billing?checkout=cancelled&cancelled_ref=OLD",
        "SSC 2&x",
      ),
    ).toBe("https://creators.sokosauti.com/billing?checkout=cancelled&cancelled_ref=SSC+2%26x");
  });
});

// Cancel on Paystack's hosted page does not stop an M-Pesa prompt already
// approved on the phone or a bank transfer already sent: the page verifies
// the reference and says nothing was charged only on Paystack's final answer.
describe("cancelledOutcome (what a cancelled return may say)", () => {
  const verified = (ok: boolean, reason: string | null) => ({ ok, reason });

  it("applies a payment that went through before the cancel as paid", () => {
    expect(cancelledOutcome(verified(true, null))).toBe("paid");
  });

  it("says nothing was charged only when Paystack says it did not go through", () => {
    expect(cancelledOutcome(verified(false, "not_successful"))).toBe("not_charged");
    expect(CANCELLED_TOAST.not_charged).toEqual({
      title: "Checkout cancelled",
      description: "Nothing was charged.",
    });
  });

  it("stays neutral while M-Pesa or a transfer is still processing, or when the check failed", () => {
    // 'pending': ongoing, processing, queued...: the STK prompt is still on the phone.
    expect(cancelledOutcome(verified(false, "pending"))).toBe("unconfirmed");
    // A fulfilment reason (ignored) is not Paystack's 'it did not go through'.
    expect(cancelledOutcome(verified(false, "not_premium"))).toBe("unconfirmed");
    // The verify call threw, or the cancel URL carried no reference.
    expect(cancelledOutcome(null)).toBe("unconfirmed");
    expect(CANCELLED_TOAST.unconfirmed.title).toBe("Checkout closed");
    expect(CANCELLED_TOAST.unconfirmed.description).toBe(
      "If you approved a payment, your Premium updates in a moment.",
    );
    expect(JSON.stringify(CANCELLED_TOAST.unconfirmed)).not.toMatch(/nothing was charged/i);
  });
});

describe("shouldUseHostedCheckout", () => {
  const as = (userAgent: string, innerWidth: number) => {
    vi.stubGlobal("window", { innerWidth });
    vi.stubGlobal("navigator", { userAgent });
  };

  it("sends the Android app (Chrome's Trusted Web Activity) to the hosted page", () => {
    as(
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
      412,
    );
    expect(shouldUseHostedCheckout()).toBe(true);
  });

  it("keeps the popup on a wide desktop browser", () => {
    as(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
      1280,
    );
    expect(shouldUseHostedCheckout()).toBe(false);
  });
});

describe("checkCancelledReturn (the page's one verify call)", () => {
  type V = { ok: boolean; reason: string | null };

  it("verifies the reference once and reads Paystack's answer", async () => {
    const pending = vi.fn(async (): Promise<V> => ({ ok: false, reason: "pending" }));
    expect(await checkCancelledReturn("SSC-PREMIUM-1", pending)).toEqual({
      outcome: "unconfirmed",
      verified: { ok: false, reason: "pending" },
    });
    expect(pending).toHaveBeenCalledTimes(1);
    expect(pending).toHaveBeenCalledWith("SSC-PREMIUM-1");

    const abandoned = async (): Promise<V> => ({ ok: false, reason: "not_successful" });
    expect((await checkCancelledReturn("SSC-PREMIUM-2", abandoned)).outcome).toBe("not_charged");

    // The M-Pesa prompt was approved before Cancel: verify applies it.
    const paid = async (): Promise<V> => ({ ok: true, reason: null });
    expect(await checkCancelledReturn("SSC-PREMIUM-3", paid)).toEqual({
      outcome: "paid",
      verified: { ok: true, reason: null },
    });
  });

  it("is unconfirmed, never not_charged, when the call fails or there is no reference", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = vi.fn(async (): Promise<V> => {
      throw new Error("Couldn't confirm this payment with Paystack yet.");
    });
    expect(await checkCancelledReturn("SSC-PREMIUM-4", failing)).toEqual({
      outcome: "unconfirmed",
      verified: null,
    });
    expect(warn).toHaveBeenCalled();

    const unused = vi.fn(async (): Promise<V> => ({ ok: false, reason: "not_successful" }));
    expect(await checkCancelledReturn(null, unused)).toEqual({
      outcome: "unconfirmed",
      verified: null,
    });
    expect(unused).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
