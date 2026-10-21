// The five rate-card formats and what the screen says about them. Pure.
import { currencyName } from "./format";
import type { DType, RateRow } from "./model";

export const RATE_FIELDS: Array<[DType, string]> = [
  ["photo", "Photo"],
  ["reel", "Reel"],
  ["video", "Video"],
  ["story", "Story"],
  ["post", "Post"],
];

export const rateOf = (rate: RateRow, t: DType) =>
  rate[`${t}_rate` as keyof RateRow] as number | null;

/** How many of the five formats have a price above 0 (a null card has none). */
export function pricedCount(rate: RateRow | null): number {
  if (!rate) return 0;
  return RATE_FIELDS.filter(([t]) => {
    const v = rateOf(rate, t);
    return v != null && v > 0;
  }).length;
}

/** "All rates are in US dollars (USD)." */
export function ratesCurrencyLine(code: string): string {
  const name = currencyName(code);
  return name ? `All rates are in ${name} (${code}).` : `All rates are in ${code}.`;
}
