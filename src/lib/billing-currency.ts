import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CURRENCIES, isCurrency, type Currency } from "@/lib/billing/pricing";

/** Where the billing page remembers a currency the account picked by hand. */
export const BILLING_CURRENCY_KEY = "ssc_billing_currency";

function savedCurrency(): Currency | null {
  try {
    const raw = window.localStorage.getItem(BILLING_CURRENCY_KEY);
    return isCurrency(raw) ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Currency the billing page prices Premium in. Starts at KES so the server
 * and the first client render agree; after mount a saved pick wins, else the
 * currency the account last paid in. Options are the currencies checkout can
 * charge (`enabled`, from the server; every table currency until it arrives)
 * and the value is clamped into them, so a price is never shown in a
 * currency checkout would refuse.
 */
export function useBillingCurrency(
  subscription: { currency?: string | null; plan?: string | null } | null | undefined,
  enabled: Currency[] | null | undefined,
): [Currency, (currency: Currency) => void, Currency[]] {
  const [currency, setCurrency] = useState<Currency>("KES");
  // A saved or hand-picked currency is never overridden by the row's.
  const picked = useRef(false);

  useEffect(() => {
    const saved = savedCurrency();
    if (saved) {
      picked.current = true;
      setCurrency(saved);
    }
  }, []);

  const rowCurrency = subscription?.currency?.toUpperCase() ?? null;
  const rowPlan = subscription?.plan ?? null;
  useEffect(() => {
    if (picked.current || !rowPlan || rowPlan === "free") return;
    if (isCurrency(rowCurrency)) setCurrency(rowCurrency);
  }, [rowCurrency, rowPlan]);

  const choose = useCallback((next: Currency) => {
    picked.current = true;
    setCurrency(next);
    try {
      window.localStorage.setItem(BILLING_CURRENCY_KEY, next);
    } catch {
      // Private mode or blocked storage: the pick still applies for this visit.
    }
  }, []);

  const options = useMemo(
    () => (enabled && enabled.length ? CURRENCIES.filter((c) => enabled.includes(c)) : CURRENCIES),
    [enabled],
  );

  // Derived rather than clamped in an effect: whatever order the saved pick,
  // the row's currency and the enabled list arrive in, no render shows a
  // currency checkout would refuse.
  const shown: Currency = options.includes(currency)
    ? currency
    : options.includes("KES")
      ? "KES"
      : (options[0] ?? "KES");

  return [shown, choose, options];
}
