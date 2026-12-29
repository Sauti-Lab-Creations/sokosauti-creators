import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  startPremiumCheckout,
  verifyPremiumPayment,
  type VerifyPremiumResult,
} from "@/lib/billing.functions";
import { checkoutReturnUrls } from "@/lib/billing/checkout-return";
import type { Billing, Currency } from "@/lib/billing/pricing";
import { UserFacingError, userFacingMessage } from "@/lib/userFacingError";

// Paystack Inline v2: https://js.paystack.co/v2/inline.js
declare global {
  interface Window {
    PaystackPop?: new () => {
      resumeTransaction: (accessCode: string, opts?: PaystackCallbacks) => void;
    };
  }
}

const SCRIPT_SRC = "https://js.paystack.co/v2/inline.js";

/** What a payment verify that failed says when the error isn't one of our sentences (C21, C22). */
export const UNCONFIRMED =
  "We'll update your plan as soon as the payment is confirmed. Check back in a few minutes.";

interface PaystackTransaction {
  reference?: string;
}

interface PaystackCallbacks {
  onSuccess?: (tx: PaystackTransaction) => void | Promise<void>;
  onCancel?: () => void;
}

/** What the verify call answered after Paystack's popup reported success. */
export type VerifiedCheckout = VerifyPremiumResult;

export type CheckoutStart =
  | { kind: "opened"; reference: string; currency: Currency; amountMinor: number }
  | { kind: "need_email" }
  | null;

let scriptPromise: Promise<void> | null = null;
function loadPaystackScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no_window"));
  if (window.PaystackPop) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    const el = existing ?? document.createElement("script");
    if (!existing) {
      el.src = SCRIPT_SRC;
      el.async = true;
      document.head.appendChild(el);
    }
    // Poll for PaystackPop: the load event may have fired already on an
    // existing tag, and PaystackPop is sometimes attached a tick after load.
    const start = Date.now();
    const timer = setInterval(() => {
      if (typeof window.PaystackPop === "function") {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > 10_000) {
        clearInterval(timer);
        scriptPromise = null;
        reject(new Error("paystack_script_timeout"));
      }
    }, 100);
    el.addEventListener(
      "error",
      () => {
        clearInterval(timer);
        scriptPromise = null;
        reject(new Error("paystack_script_failed"));
      },
      { once: true },
    );
  });
  return scriptPromise;
}

function warmupPaystack(): void {
  if (typeof document === "undefined") return;
  if (!document.querySelector<HTMLLinkElement>('link[href="https://js.paystack.co"]')) {
    const link = document.createElement("link");
    link.rel = "preconnect";
    link.href = "https://js.paystack.co";
    document.head.appendChild(link);
  }
  void loadPaystackScript().catch(() => undefined);
}

/**
 * Phones and in-app browsers get Paystack's hosted page; the popup is cramped
 * there. The creators Android app (a Trusted Web Activity in Chrome) always
 * matches: its user agent says Android. The hosted page leaves the app's
 * origin, so the TWA shows its Custom Tab bar over Paystack; the callback and
 * cancel URLs bring the buyer back to /billing in the same tab, where app
 * mode (sessionStorage) is still on.
 */
export function shouldUseHostedCheckout(): boolean {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  return (
    window.innerWidth < 768 ||
    /Android|iPhone|iPad|iPod|Mobile|Instagram|FBAN|FBAV|TikTok/i.test(ua)
  );
}

function openPaystack(
  data: { access_code: string; authorization_url: string },
  callbacks: PaystackCallbacks,
  hosted: boolean,
): void {
  if (data.authorization_url && (hosted || typeof window.PaystackPop !== "function")) {
    window.location.assign(data.authorization_url);
    return;
  }
  // Our sentence, shown as-is (D1: it names the checkout the person opened).
  if (typeof window.PaystackPop !== "function")
    throw new UserFacingError("Paystack didn't load. Please try again.", "unavailable");
  new window.PaystackPop().resumeTransaction(data.access_code, callbacks);
}

/**
 * Opens Paystack's checkout for Premium straight away: the popup on a wide
 * screen, the hosted page on a phone and in the Android app (which returns to
 * /billing?checkout=success&reference=…, or
 * /billing?checkout=cancelled&cancelled_ref=… from its cancel button, which
 * /billing verifies too). After the popup reports success the payment is
 * verified server-side, so the plan applies even when the relayed webhook is late.
 */
export function usePaystackCheckout() {
  const startFn = useServerFn(startPremiumCheckout);
  const verifyFn = useServerFn(verifyPremiumPayment);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    warmupPaystack();
  }, []);

  const openCheckout = useCallback(
    async (opts: {
      billing: Billing;
      currency: Currency;
      /** Needed when the account has no email Paystack accepts. */
      billingEmail?: string | null;
      /** `verified` is null when the verify call failed; `error` then says why. */
      onSuccess?: (
        reference: string,
        verified: VerifiedCheckout | null,
        error: string | null,
      ) => void;
      onClose?: () => void;
    }): Promise<CheckoutStart> => {
      setLoading(true);
      try {
        const hosted = shouldUseHostedCheckout();
        // A failed script load falls back to the hosted page.
        if (!hosted) await loadPaystackScript().catch(() => undefined);
        // The hosted page replaces this one, so its cancel button needs a way back here.
        const leavesPage = hosted || typeof window.PaystackPop !== "function";
        const res = await startFn({
          data: {
            billing: opts.billing,
            currency: opts.currency,
            billing_email: opts.billingEmail?.trim() || null,
            ...checkoutReturnUrls(window.location.origin, leavesPage),
          },
        });
        if (res.kind === "need_email") return { kind: "need_email" };

        openPaystack(
          res,
          {
            onSuccess: async (tx) => {
              const ref = tx?.reference || res.reference;
              let verified: VerifiedCheckout | null = null;
              let error: string | null = null;
              try {
                verified = await verifyFn({ data: { reference: ref } });
              } catch (e) {
                error = userFacingMessage(e, UNCONFIRMED);
                console.warn("[billing] verify after checkout failed", e);
              }
              opts.onSuccess?.(ref, verified, error);
            },
            onCancel: () => opts.onClose?.(),
          },
          hosted,
        );
        return {
          kind: "opened",
          reference: res.reference,
          currency: res.currency,
          amountMinor: res.amountMinor,
        };
      } catch (e: unknown) {
        console.error("[billing] checkout error", e);
        toast.error("Couldn't open checkout", {
          description: userFacingMessage(
            e,
            "Checkout didn't open. Nothing was charged. Try again in a few minutes.",
          ),
        });
        return null;
      } finally {
        setLoading(false);
      }
    },
    [startFn, verifyFn],
  );

  return { openCheckout, loading };
}
