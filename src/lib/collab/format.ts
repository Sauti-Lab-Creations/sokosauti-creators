// Display formatting for the Collabs screen. Pure: no React, no server imports,
// so the unit tests read it directly. Every helper returns null (or "Not set")
// rather than inventing a value the data does not hold: an amount of 0 or less
// is never shown, and currencies are never converted.

import {
  FORMAT_KIND,
  displayTitle,
  formatLabel,
  formatPlural,
  type FormatKey,
} from "@/lib/vocabulary";
import type { PayoutAccount } from "@/lib/payout.functions";
import type { Breakdown } from "./model";

const SYMBOL: Record<string, string> = {
  USD: "$",
  KES: "KSh ",
  NGN: "₦",
  GHS: "GH₵",
  ZAR: "R ",
};

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Normalised ISO code ("kes " → "KES"), or null when there is none. */
export function currencyCode(currency: string | null | undefined): string | null {
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  return code ? code : null;
}

function grouped(amount: number, maxFraction = 2): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : Math.min(2, maxFraction),
    maximumFractionDigits: maxFraction,
  }).format(amount);
}

/**
 * "$1,000", "KSh 122,550", "KSh 12,255.50", "XOF 5,000".
 * Null for a missing, non-finite, zero or negative amount, or a missing currency.
 */
export function formatMoney(
  amount: number | null | undefined,
  currency: string | null | undefined,
): string | null {
  if (amount == null || !Number.isFinite(amount) || amount <= 0) return null;
  const code = currencyCode(currency);
  if (!code) return null;
  return `${SYMBOL[code] ?? `${code} `}${grouped(amount)}`;
}

/** The hero split: { symbol: "KSh", number: "2,205,900" }; null like formatMoney. */
export function moneyParts(
  amount: number | null | undefined,
  currency: string | null | undefined,
): { symbol: string; number: string } | null {
  const text = formatMoney(amount, currency);
  const code = currencyCode(currency);
  if (!text || !code || amount == null) return null;
  return { symbol: (SYMBOL[code] ?? code).trim(), number: grouped(amount) };
}

/** A rate tile value: "$1,000", or "Not set" for null or 0 (never "$0"). */
export function formatRate(
  v: number | null | undefined,
  currency: string | null | undefined,
): string {
  return (v != null && v > 0 ? formatMoney(v, currency ?? "USD") : null) ?? "Not set";
}

const RATE_INPUT = /^\d+(\.\d{1,2})?$/;

/** A typed rate: blank → null (not offered); "1,000" → 1000; 0, negatives and junk are errors. */
export function parseRateInput(text: string): { ok: true; value: number | null } | { ok: false } {
  const raw = text.replace(/[,\s]/g, "");
  if (raw === "") return { ok: true, value: null };
  if (!RATE_INPUT.test(raw)) return { ok: false };
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? { ok: true, value: n } : { ok: false };
}

/** Minor units, so sums never pick up float drift. */
const MINOR = 100;

/**
 * Sums per currency, never across currencies. Items without a positive amount
 * or a currency are skipped (the caller counts them separately).
 */
export function sumByCurrency(
  items: ReadonlyArray<{ amount: number; currency: string } | null | undefined>,
): Map<string, { sum: number; count: number }> {
  const minor = new Map<string, { minor: number; count: number }>();
  for (const item of items) {
    if (!item || !Number.isFinite(item.amount) || item.amount <= 0) continue;
    const code = currencyCode(item.currency);
    if (!code) continue;
    const prev = minor.get(code) ?? { minor: 0, count: 0 };
    minor.set(code, {
      minor: prev.minor + Math.round(item.amount * MINOR),
      count: prev.count + 1,
    });
  }
  const out = new Map<string, { sum: number; count: number }>();
  for (const [code, v] of minor) out.set(code, { sum: v.minor / MINOR, count: v.count });
  return out;
}

/** Currency lines in display order: most collabs first, then KES, then by code. */
export function orderedCurrencyLines(
  sums: Map<string, { sum: number; count: number }>,
): Array<{ currency: string; sum: number; count: number }> {
  return [...sums.entries()]
    .map(([currency, v]) => ({ currency, ...v }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        Number(b.currency === "KES") - Number(a.currency === "KES") ||
        a.currency.localeCompare(b.currency),
    );
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A date-only value ("2026-10-24") is a local calendar day, not UTC midnight. */
export function parseDay(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = DATE_ONLY.exec(s.trim());
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function dayFormat(d: Date, now: number, locale?: string): Intl.DateTimeFormat {
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** "24 Oct" in the creator's locale; with the year when it is not this year. */
export function formatDay(
  s: string | null | undefined,
  now: number,
  locale?: string,
): string | null {
  const d = parseDay(s);
  return d ? dayFormat(d, now, locale).format(d) : null;
}

/** "3 – 30 Nov", "28 Oct – 3 Nov", "From 3 Nov", "Ends 30 Nov"; null with no dates. */
export function formatRange(
  start: string | null | undefined,
  end: string | null | undefined,
  now: number,
  locale?: string,
): string | null {
  const a = parseDay(start);
  const b = parseDay(end);
  if (a && b) {
    const thisYear = new Date(now).getFullYear();
    const withYear = a.getFullYear() !== thisYear || b.getFullYear() !== thisYear;
    const f = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      ...(withYear ? { year: "numeric" } : {}),
    });
    if (b.getTime() < a.getTime()) return `${f.format(a)} – ${f.format(b)}`;
    const range = (f as Intl.DateTimeFormat & { formatRange?: (x: Date, y: Date) => string })
      .formatRange;
    return typeof range === "function"
      ? range.call(f, a, b).replace(/\s*[–-]\s*/, " – ")
      : `${f.format(a)} – ${f.format(b)}`;
  }
  if (a) return `From ${dayFormat(a, now, locale).format(a)}`;
  if (b) return `Ends ${dayFormat(b, now, locale).format(b)}`;
  return null;
}

/**
 * When a campaign really ends: SokoSauti's relay reads a date-only end date as
 * 23:59:59 UTC on that day (`end_date + "T23:59:59Z"`).
 */
export function campaignEndMs(end: string | null | undefined): number | null {
  if (!end) return null;
  const ms = DATE_ONLY.test(end.trim()) ? Date.parse(`${end.trim()}T23:59:59Z`) : Date.parse(end);
  return Number.isFinite(ms) ? ms : null;
}

/** Whether the campaign has ended by the relay's rule. No end date never ends. */
export function campaignEnded(end: string | null | undefined, now: number): boolean {
  const ms = campaignEndMs(end);
  return ms != null && now > ms;
}

/** "4 days left", "5 hours left", "Under 1 hour left", or overdue. Null without an end date. */
export function dueInfo(
  end: string | null | undefined,
  now: number,
): { overdue: boolean; text: string } | null {
  const endMs = campaignEndMs(end);
  if (endMs == null) return null;
  const ms = endMs - now;
  if (ms <= 0) return { overdue: true, text: "End date passed" };
  if (ms < HOUR_MS) return { overdue: false, text: "Under 1 hour left" };
  if (ms < 48 * HOUR_MS) {
    const h = Math.floor(ms / HOUR_MS);
    return { overdue: false, text: `${h} ${h === 1 ? "hour" : "hours"} left` };
  }
  return { overdue: false, text: `${Math.floor(ms / DAY_MS)} days left` };
}

function rtf(locale?: string) {
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
}

/** "just now", "5 hours ago", "yesterday", "3 days ago", "on 12 Oct". Null when invalid. */
export function sentAgo(
  createdAt: string | null | undefined,
  now: number,
  locale?: string,
): string | null {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(t)) return null;
  const ms = Math.max(0, now - t);
  if (ms < HOUR_MS) return "just now";
  if (ms < DAY_MS) return rtf(locale).format(-Math.floor(ms / HOUR_MS), "hour");
  if (ms < 7 * DAY_MS) return rtf(locale).format(-Math.floor(ms / DAY_MS), "day");
  return `on ${formatDay(new Date(t).toISOString(), now, locale)}`;
}

/** Whole days since a timestamp, or null when invalid. */
export function daysSince(createdAt: string | null | undefined, now: number): number | null {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  return Number.isFinite(t) ? Math.floor(Math.max(0, now - t) / DAY_MS) : null;
}

/** "just now" under a minute, then "5 minutes ago", "2 hours ago", "yesterday". */
export function relativeUpdated(
  ms: number | null | undefined,
  now: number,
  locale?: string,
): string {
  if (!ms || !Number.isFinite(ms)) return "just now";
  const diff = Math.max(0, now - ms);
  if (diff < 60_000) return "just now";
  if (diff < HOUR_MS) return rtf(locale).format(-Math.floor(diff / 60_000), "minute");
  if (diff < DAY_MS) return rtf(locale).format(-Math.floor(diff / HOUR_MS), "hour");
  return rtf(locale).format(-Math.floor(diff / DAY_MS), "day");
}

/** The formats in the order lines list them (stored keys; the words come from src/lib/vocabulary.ts). */
const TYPE_ORDER = ["photo", "reel", "video", "post"] as const;

/** "2 Photos · 1 Video" (key `reel` is a Video, key `video` a Reel); null when the booking lists nothing. */
export function deliverablesLine(bd: Breakdown | null | undefined): string | null {
  const parts: string[] = [];
  for (const t of TYPE_ORDER) {
    const c = bd?.[t]?.count ?? 0;
    if (c > 0) parts.push(`${c} ${c === 1 ? formatLabel(t) : formatPlural(t)}`);
  }
  return parts.length ? parts.join(" · ") : null;
}

/** "2 photos and 1 video", for a sentence; null when the booking lists nothing. */
export function deliverablesSentence(bd: Breakdown | null | undefined): string | null {
  const parts: string[] = [];
  for (const t of TYPE_ORDER) {
    const c = bd?.[t]?.count ?? 0;
    if (c > 0) parts.push(`${c} ${(c === 1 ? formatLabel(t) : formatPlural(t)).toLowerCase()}`);
  }
  if (!parts.length) return null;
  return parts.length === 1
    ? parts[0]!
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The singular display name of a deliverable type: "Video" for key `reel`, "Reel" for `video`. */
export function typeName(t: (typeof TYPE_ORDER)[number]): string {
  return formatLabel(t);
}

/**
 * SokoSauti's machine line ("2 × photo, 1 × reel"): the first line of `deliverables_description`.
 * Bookings made before Story was retired (25 Oct 2026) can still carry "1 × story" in it; the line
 * is recognised all the same, and the breakdown's words (which skip Story) take its place.
 */
const MACHINE_LINE =
  /^\d+ × (photo|reel|video|story|post)(, \d+ × (photo|reel|video|story|post))*$/;

/**
 * "What to deliver" as people read it (reels-rename 8): SokoSauti stores the booking's machine line
 * in stored keys first ("1 × reel"); it is shown as the breakdown's words ("1 Video") and the rest,
 * the brand's direction, as written. A description that doesn't start with that line is shown as is.
 */
export function whatToDeliverText(
  description: string | null | undefined,
  bd: Breakdown | null | undefined,
): string | null {
  const text = typeof description === "string" ? description.trim() : "";
  if (!text) return null;
  const [first, ...rest] = text.split("\n");
  if (!MACHINE_LINE.test(first!.trim())) return text;
  const line = deliverablesLine(bd);
  const direction = rest.join("\n").trim();
  return [line, direction].filter(Boolean).join("\n") || null;
}

/**
 * A delivered item's name (reels-rename 8): its title as people read it (an automatic title made
 * with the old word, "Reel by Amina" on a key `reel` item, shows today's word), else its format's
 * label ("Video" for key `reel`), else "Deliverable". Never the raw key.
 */
export function deliverableName(
  item: { title?: string | null; content_type?: string | null },
  creatorName?: string | null,
): string {
  const key = (item.content_type ?? "") as FormatKey;
  const known = key in FORMAT_KIND;
  const title = item.title?.trim();
  if (title) {
    return known
      ? displayTitle({ type: FORMAT_KIND[key], title, creator: { display_name: creatorName } })
      : title;
  }
  return known ? formatLabel(key) : "Deliverable";
}

/** "M-PESA •••• 4821", "Bank account". Only a real 4-digit tail is shown. */
export function accountLabel(
  a: Pick<PayoutAccount, "bank_name" | "type" | "account_last4"> | null | undefined,
): string {
  if (!a) return "your payout account";
  const name = a.bank_name?.trim() || (a.type === "mobile_money" ? "Mobile money" : "Bank account");
  return /^\d{4}$/.test(a.account_last4 ?? "") ? `${name} •••• ${a.account_last4}` : name;
}

/** First letters of up to two words: "Safari Sips" → "SS". */
export function initials(name: string | null | undefined): string | null {
  const letters = (name ?? "")
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return letters || null;
}

const CURRENCY_NAMES: Record<string, string> = {
  USD: "US dollars",
  KES: "Kenyan shillings",
  NGN: "Nigerian naira",
  GHS: "Ghanaian cedis",
  ZAR: "South African rand",
};

/** "US dollars" for USD; Intl's name for other codes; null when there is none. */
export function currencyName(code: string): string | null {
  if (CURRENCY_NAMES[code]) return CURRENCY_NAMES[code];
  try {
    const DN = (Intl as typeof Intl & { DisplayNames?: typeof Intl.DisplayNames }).DisplayNames;
    if (!DN) return null;
    const name = new DN(undefined, { type: "currency" }).of(code);
    return name && name !== code ? name : null;
  } catch {
    return null;
  }
}

/** "1 collab", "3 collabs". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
