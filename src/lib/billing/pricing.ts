// Creators Premium price table and the ownership markers this app puts on the
// Paystack merchant account it shares with SokoSauti. Pure data only: no
// secrets, no server imports, so the billing page, the server and the unit
// tests all read the same numbers. Amounts are in the SMALLEST currency unit.
// See docs/premium-lifecycle.md.

export type Currency = "KES" | "USD";
export type Billing = "monthly" | "yearly";
/** Free (tier 0) and Premium (tier 1). Never SokoSauti's lite / starter / pro. */
export type PlanKey = "free" | "premium";
/** The plans that are paid for. */
export type Plan = "premium";

/** Currencies the table supports, in display order (KES is the default). */
export const CURRENCIES: Currency[] = ["KES", "USD"];

/** Yearly is monthly × 12 less 20%, as on SokoSauti. */
export const PRICING: Record<Currency, Record<Plan, Record<Billing, number>>> = {
  KES: { premium: { monthly: 65_000, yearly: 624_000 } },
  USD: { premium: { monthly: 500, yearly: 4_800 } },
};

/** Whether the page offers the Billing period toggle. */
export const YEARLY_ENABLED = true;

/** Pi Network price (mainnet only), one month at a time. */
export const PI_PREMIUM_MONTHLY = 50;

/**
 * Every creators Paystack plan name starts with this. SokoSauti routes events
 * for plans named this way to this app and never claims them, so nobody may
 * give a non-creators plan a name that starts with it.
 */
export const PAYSTACK_PLAN_PREFIX = "SokoSauti Creators";

/** Paystack's interval names for our billing periods. */
export const PAYSTACK_INTERVAL: Record<Billing, "monthly" | "annually"> = {
  monthly: "monthly",
  yearly: "annually",
};

/** "SokoSauti Creators Premium · Monthly · USD". */
export function paystackPlanName(billing: Billing, currency: Currency): string {
  return `${PAYSTACK_PLAN_PREFIX} Premium · ${billing === "yearly" ? "Yearly" : "Monthly"} · ${currency}`;
}

/** Checkout metadata markers: `{ app: 'creators', purpose: 'creator_premium', ... }`. */
export const METADATA_APP = "creators";
export const PURPOSE = "creator_premium";
/** What checkouts sent before the lifecycle (one month, no plan or billing). */
export const LEGACY_PURPOSE = "premium_subscription_1mo";

/** Reference prefixes: SSC-… today, ss_premium_… before the lifecycle. */
export const REFERENCE_PREFIX = "SSC-";
export const LEGACY_REFERENCE_PREFIX = "ss_premium_";

/**
 * A checkout reference: SSC-PREMIUM-{MONTHLY|YEARLY}-{yyyymmdd}-{RAND10}.
 * Paystack only accepts alphanumerics plus - . = (no underscores).
 */
export function premiumReference(billing: Billing, now: Date = new Date(), rand?: string): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, "");
  const raw = rand ?? crypto.randomUUID().replace(/-/g, "");
  const suffix = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10)
    .padEnd(10, "0");
  return `${REFERENCE_PREFIX}PREMIUM-${billing.toUpperCase()}-${stamp}-${suffix}`;
}

export function isCurrency(x: unknown): x is Currency {
  return x === "KES" || x === "USD";
}

export function isBilling(x: unknown): x is Billing {
  return x === "monthly" || x === "yearly";
}

export function isPlan(x: unknown): x is Plan {
  return x === "premium";
}

/**
 * Currencies checkout may charge in: env PAYSTACK_ENABLED_CURRENCIES
 * (default 'KES,USD'), limited to the table and kept in display order; KES
 * when nothing valid is left.
 */
export function enabledCurrencies(env?: string | null): Currency[] {
  const raw =
    env ??
    (typeof process !== "undefined" ? process.env.PAYSTACK_ENABLED_CURRENCIES : undefined) ??
    "KES,USD";
  const wanted = new Set(
    (raw || "KES,USD")
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean),
  );
  const out = CURRENCIES.filter((c) => wanted.has(c));
  return out.length ? out : ["KES"];
}
