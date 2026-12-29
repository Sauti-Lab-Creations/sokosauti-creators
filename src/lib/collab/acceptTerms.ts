// The Accept sheet (AD-SPEC 2.4, phase 2; licence v2, LICENCE-V2.md C1): what a creator agrees to
// when a booking carries the brand ad licence. Shown only when bookings.list returns ad_terms for the
// booking, so a build talking to an older SokoSauti never shows terms that would not be recorded;
// without them the old one-tap accept stays. The bullets are chosen by the booking's licence version
// (ACCEPT_BULLETS); "Accept and agree" sends ad_terms (the booking's version) and ad_sheet (the
// version whose bullets were shown) with booking.update_status.

import { brandMention, partnershipLine } from "@/lib/paidLabel";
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

/**
 * A booking sent under a licence version that is no longer the newest in force (bookings.list
 * `ad_terms.current === false`): it can't be agreed to, so the brand has to send it again
 * (TERMS_OUTDATED). A SokoSauti that doesn't say counts as current.
 */
export function termsOutdated(b: Booking): boolean {
  return needsAgreement(b) && b.ad_terms.current === false;
}

/** A licence version this build has no bullets for (TERMS_UNSUPPORTED): never accepted from here. */
export function termsUnsupported(b: Booking): boolean {
  return needsAgreement(b) && !Object.hasOwn(ACCEPT_BULLETS, b.ad_terms.version);
}

export type BulletKey = "make" | "label" | "changes" | "ads" | "free";
export type Bullet = { key: BulletKey; text: string };

export type AcceptSheetView = {
  title: string;
  bullets: Bullet[];
  /** The licence exactly as SokoSauti keeps it, and its version (sent back on accept). */
  licence: { version: string; text: string };
};

/** What the bullets are written from. */
type BulletCtx = {
  /** "You'll make 1 video for $1,000." (key `reel`: a Home video) */
  make: string;
  /** "@support", else the business name, else "the brand". */
  them: string;
  /** The brand as named in the title, or null when nobody is named. */
  brand: string | null;
  /** "@iam_ian", else "you". */
  me: string;
  /** The label as fans see it: "@support × @iam_ian" (partnershipLine). */
  pair: string;
  /** "12 months". */
  months: string;
};

/**
 * The bullets of each licence version. A version is never reworded: v1's are what the creator who
 * agreed to v1 saw, word for word. A new version gets its own entry here, published before
 * SokoSauti issues it (a version without one can't be accepted: TERMS_UNSUPPORTED).
 */
export const ACCEPT_BULLETS: Record<string, (c: BulletCtx) => Bullet[]> = {
  v1: (c) => [
    { key: "make", text: c.make },
    {
      key: "label",
      text: `Each post shows “Paid partnership” with ${c.them} × ${c.me}.`,
    },
    {
      key: "ads",
      text:
        `If ${c.them} approves a post, SokoSauti keeps a copy for them. After you're paid they can ` +
        `run it as an ad on SokoSauti Creators for ${c.months}, credited to you, even if you delete ` +
        `the post. You still own your work.`,
    },
    {
      key: "free",
      text: `You can work with any other brand, including ${c.brand ? `${c.brand}'s` : "their"} competitors.`,
    },
  ],
  // Licence v2 (the owner's model, 30 Oct 2026): the post is the creator's, a version the brand sent
  // back is never saved for it, and an approved one runs as the brand's own ad, without the
  // creator's username or caption.
  v2: (c) => [
    { key: "make", text: c.make },
    {
      key: "label",
      text: `Each post is yours, labelled “Paid partnership” with ${c.pair}. Only you decide if it stays up.`,
    },
    {
      key: "changes",
      text: `Asked for changes? You can post a new version. ${capitalised(c.them)} can never save or run a version they sent back.`,
    },
    {
      key: "ads",
      text:
        `If ${c.them} approves a post, they can save the photo or video and run it as their own ad ` +
        `on SokoSauti Creators for ${c.months} from your payout or their approval, whichever is ` +
        `later, even if you delete your post. The ad shows your photo or video, without adding ` +
        `your username or caption.`,
    },
    { key: "free", text: "You still own your work and can work with any brand." },
  ],
};

/** "the brand" at the start of a sentence; a name or an @username stays as it is. */
function capitalised(s: string): string {
  return s === "the brand" ? "The brand" : s;
}

const usernameRe = /^[a-z0-9_]{3,30}$/;

function mention(username: string | null | undefined): string | null {
  const u = (username ?? "").replace(/^@/, "").trim().toLowerCase();
  return usernameRe.test(u) ? `@${u}` : null;
}

/**
 * The brand as the sheet names it: "@{username}" as SokoSauti names it, else its business name (no
 * "@", so it never points at another account), else null.
 */
export function brandWordOf(b: Booking): string | null {
  const handle = mention(b.brand?.username);
  const business = (b.brand?.business_name ?? b.brand_name ?? "").trim();
  return handle ?? (business && business !== "Brand" ? business : null);
}

/**
 * The sheet's words for the booking's licence version, or null for a version this build has no
 * bullets for. The brand is brandWordOf, else "the brand"; `you` is the creator's handle. The pair
 * is the label as fans will see it on the posts: the brand's @username when it has a SokoSauti
 * Creators profile, else its business name (partnershipLine).
 */
export function acceptSheetView(
  b: Booking & { ad_terms: AdTerms },
  you: string | null | undefined,
): AcceptSheetView | null {
  const bullets = Object.hasOwn(ACCEPT_BULLETS, b.ad_terms.version)
    ? ACCEPT_BULLETS[b.ad_terms.version]
    : undefined;
  if (!bullets) return null;
  const brand = brandWordOf(b);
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
  const business = (b.brand?.business_name ?? b.brand_name ?? "").trim();
  const labelBrand = {
    username: mention(b.brand?.username)?.slice(1) ?? null,
    name: business && business !== "Brand" ? business : null,
    handle: b.brand?.profile_handle?.trim() || null,
  };
  const youHandle = me === "you" ? null : me.slice(1);
  const pair =
    youHandle && brandMention(labelBrand)
      ? partnershipLine(labelBrand, youHandle)
      : `${them} × ${me}`;
  return {
    title: brand ? `Accept ${brand}'s booking?` : "Accept this booking?",
    bullets: bullets({ make, them, brand, me, pair, months }),
    licence: { version: b.ad_terms.version, text: b.ad_terms.summary },
  };
}
