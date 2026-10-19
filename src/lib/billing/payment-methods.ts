import type { Currency } from "./pricing";

/**
 * Paystack channels offered per currency: what checkout sends as `channels`,
 * and what the billing page names in its one line about renewals. Paystack's
 * checkout is where the buyer actually picks; it only shows channels the
 * merchant account has enabled, so listing extras is safe.
 *  - KES: M-Pesa and Airtel Money arrive through `mobile_money`
 *  - USD: international cards
 * Only a card can leave a reusable authorization, so only a card payment can
 * start an automatically renewing Paystack subscription.
 */
export type PaymentMethod = "card" | "mobile_money" | "bank_transfer" | "bank" | "ussd";

export const CURRENCY_CHANNELS: Record<Currency, PaymentMethod[]> = {
  KES: ["mobile_money", "card", "bank_transfer"],
  USD: ["card"],
};

const METHODS: readonly PaymentMethod[] = ["card", "mobile_money", "bank_transfer", "bank", "ussd"];

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === "string" && (METHODS as readonly string[]).includes(value);
}

/** Label for a method as the market knows it. */
export function paymentMethodLabel(method: PaymentMethod, currency: Currency): string {
  switch (method) {
    case "card":
      return currency === "USD" ? "International card" : "Card";
    case "mobile_money":
      return currency === "KES" ? "M-Pesa / Airtel Money" : "Mobile money";
    case "bank_transfer":
      return "Bank transfer";
    case "bank":
      return "Bank account";
    case "ussd":
      return "USSD";
  }
}
