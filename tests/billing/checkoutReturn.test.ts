// Coming back from Paystack's hosted checkout, which phones and the Android
// app (a Trusted Web Activity) always use: the URLs Paystack is given and
// how /billing reads its query (src/lib/billing/checkout-return.ts), and
// which browsers get the hosted page (usePaystackCheckout).
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkoutReturnUrls, readCheckoutReturn } from "../../src/lib/billing/checkout-return";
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

  it("reads the cancel button's return as cancelled, never verifying it", () => {
    expect(readCheckoutReturn({ checkout: "cancelled" })).toEqual({ kind: "cancelled" });
    expect(readCheckoutReturn({ checkout: "cancelled", reference: "SSC-3" })).toEqual({
      kind: "cancelled",
    });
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
