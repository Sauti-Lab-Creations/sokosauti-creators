// The Accept sheet (AD-SPEC 2.4, phase 2): what a creator agrees to when a booking carries the brand
// ad licence. Shown only when bookings.list returns ad_terms for the booking, so a build talking to
// an older SokoSauti never shows terms that would not be recorded; without them the old one-tap
// accept stays. "Accept and agree" sends ad_terms (the version shown) with booking.update_status.

import { deliverablesSentence, formatMoney } from "./format";
import { dealOf } from "./money";
import type { AdTerms, Booking } from "./model";

/** The sheet opens instead of the one-tap accept: a licence the creator hasn't agreed to yet. */
export function needsAgreement(b: Booking): b is Booking & { ad_terms: AdTerms } {
  return b.status === "pending" && !!b.ad_terms && !b.ad_terms.creatorAcceptedAt;
}

/** What Collabs says when a booking's licence can't be shown, so it can't be accepted yet. */
export const TERMS_UNAVAILABLE = "We couldn't load this booking's terms. Try again.";

/**
 * A pending booking that carries a licence whose terms didn't arrive (SokoSauti's read failed, or
 * they didn't parse): neither the sheet nor the one-tap accept, which would skip the agreement.
 */
export function termsMissing(b: Booking): boolean {
  if (b.status !== "pending" || b.ad_terms) return false;
  return b.ad_terms_unavailable === true || !!b.ad_licence_version;
}

export type AcceptSheetView = {
  title: string;
  bullets: Array<{ key: "make" | "label" | "ads" | "free"; text: string }>;
  /** The licence exactly as SokoSauti keeps it, and its version (sent back on accept). */
  licence: { version: string; text: string };
};

const usernameRe = /^[a-z0-9_]{3,30}$/;

function mention(username: string | null | undefined): string | null {
  const u = (username ?? "").replace(/^@/, "").trim().toLowerCase();
  return usernameRe.test(u) ? `@${u}` : null;
}

/**
 * The sheet's words. The brand is "@{username}" as SokoSauti names it, else its business name (no
 * "@", so it never points at another account), else "the brand"; `you` is the creator's handle.
 */
export function acceptSheetView(
  b: Booking & { ad_terms: AdTerms },
  you: string | null | undefined,
): AcceptSheetView {
  const handle = mention(b.brand?.username);
  const business = (b.brand?.business_name ?? b.brand_name ?? "").trim();
  const brand = handle ?? (business && business !== "Brand" ? business : null);
  const me = mention(you) ?? (you?.trim() ? `@${you.trim().replace(/^@/, "")}` : "you");
  const what = deliverablesSentence(b.deliverables_breakdown);
  const deal = dealOf(b);
  // "KSh 12,000" stays on one line.
  const price = deal
    ? (formatMoney(deal.amount, deal.currency)?.replace(" ", "\u00a0") ?? null)
    : null;
  const make = what
    ? price
      ? `You'll make ${what} for ${price}.`
      : `You'll make ${what}.`
    : price
      ? `You'll make the posts in this booking for ${price}.`
      : "You'll make the posts in this booking.";
  const months = b.ad_terms.months === 1 ? "1 month" : `${b.ad_terms.months} months`;
  const them = brand ?? "the brand";
  return {
    title: brand ? `Accept ${brand}'s booking?` : "Accept this booking?",
    bullets: [
      { key: "make", text: make },
      {
        key: "label",
        text: `Each post shows “Paid partnership” with ${them} × ${me}.`,
      },
      {
        key: "ads",
        text:
          `If ${them} approves a post, SokoSauti keeps a copy for them. After you're paid they can ` +
          `run it as an ad on SokoSauti Creators for ${months}, credited to you, even if you delete ` +
          `the post. You still own your work.`,
      },
      {
        key: "free",
        text: `You can work with any other brand, including ${brand ? `${brand}'s` : "their"} competitors.`,
      },
    ],
    licence: { version: b.ad_terms.version, text: b.ad_terms.summary },
  };
}
