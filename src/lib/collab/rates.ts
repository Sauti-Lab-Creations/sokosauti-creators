// The four rate-card formats and what the screen says about them. Pure.
import { formatLabel, formatPlace } from "@/lib/vocabulary";
import { currencyName } from "./format";
import type { DType, RateRow } from "./model";

/**
 * The rate card's rows in stored order (photo, reel, video, post), each with its label from
 * src/lib/vocabulary.ts: key `reel` is a "Video" (Home feed), key `video` a "Reel" (Reels tab).
 */
export const RATE_FIELDS: Array<[DType, string]> = (["photo", "reel", "video", "post"] as const).map(
  (key): [DType, string] => [key, formatLabel(key)],
);

/** Where a format's post lives, under its label on the rate card: "Home feed" or "Reels tab". */
export function ratePlace(key: DType): string {
  return formatPlace(key);
}

export const rateOf = (rate: RateRow, t: DType) =>
  rate[`${t}_rate` as keyof RateRow] as number | null;

/** How many of the four formats have a price above 0 (a null card has none). */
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
