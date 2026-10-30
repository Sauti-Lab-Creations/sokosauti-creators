// What a post says about money (AD-SPEC 2.1 and 2.2). Shared by the server read paths and every
// surface that shows it, so "Paid partnership" only ever means a row the server wrote.
//
// - booked: a brand booked and paid for the post on SokoSauti. Only post_bookings (migration 0021,
//   written by the server after SokoSauti's relay confirmed the booking) makes this label. Fans
//   see "@brand × @creator" and a shield with "Paid partnership".
// - deal: the creator says a brand paid them or sent them something (posts.collab_brand, their own
//   text). "Brand deal · {brand}", muted, no shield. SokoSauti didn't arrange it and hasn't checked
//   it.
//   A post with no row whose brand is one the creator has a SokoSauti booking with (fromBooking:
//   made by an older build, before 0021, or delivered and not bound yet) is no claim of theirs: it
//   keeps "Brand deal · {brand}" with words that say only what is known.
// - null: nothing to say. A booked post whose booking was refunded or cancelled shows nothing: its
//   collab_brand was SokoSauti's text, not the creator's claim.

/** Who booked, as SokoSauti named them. `handle` is set when the brand has a profile here. */
export type PaidBrand = {
  /** The brand's SokoSauti username (lower case), or null. */
  username: string | null;
  /** The brand's SokoSauti business name, or null. */
  name: string | null;
  /** The handle of the brand's SokoSauti Creators profile (brand sign-in), or null. */
  handle: string | null;
};

export type PaidLabel =
  | {
      kind: "booked";
      brand: PaidBrand;
      /** When SokoSauti confirmed the booking (post_bookings.verified_at). */
      since: string;
    }
  | {
      kind: "deal";
      brand: string;
      /** The brand matches one of the creator's SokoSauti bookings, so it may not be their text. */
      fromBooking?: true;
    }
  | null;

/** The post_bookings columns a label is built from. */
export type BookedRow = {
  booking_state: string;
  brand_name: string | null;
  brand_username: string | null;
  brand_user_id: string | null;
  verified_at: string;
};

/** The booking states that show the label: open (not settled yet) and paid. */
const LABELLED_STATES = new Set(["open", "paid"]);

/**
 * A post's label from its creator-written brand and its post_bookings row (undefined when it has
 * none). `handle` is the brand's SokoSauti Creators profile handle, when it has one.
 */
export function paidLabel(
  collabBrand: string | null | undefined,
  row: BookedRow | null | undefined,
  handle: string | null = null,
): PaidLabel {
  if (row) {
    if (!LABELLED_STATES.has(row.booking_state)) return null;
    return {
      kind: "booked",
      brand: {
        username: row.brand_username || null,
        name: row.brand_name?.trim() || null,
        handle: handle || null,
      },
      since: row.verified_at,
    };
  }
  const brand = collabBrand?.trim();
  return brand ? { kind: "deal", brand } : null;
}

/**
 * The label of a post as the client has it: the server's `paid`, or, from a server older than the
 * label (an open tab), the creator's own text as a Brand deal.
 */
export function labelOf(post: { paid?: PaidLabel; collab_brand?: string | null }): PaidLabel {
  if (post.paid !== undefined) return post.paid;
  return paidLabel(post.collab_brand, null);
}

/**
 * How the brand is named in "@brand × @creator" (AD-SPEC 2.1): "@username" linking to its profile
 * here when it has one; else its business name without "@", so it never points at another account;
 * else "@username" as plain text. Null when SokoSauti gave neither (the literal "Brand" never shows).
 */
export function brandMention(brand: PaidBrand): { text: string; handle: string | null } | null {
  if (brand.handle) return { text: `@${brand.username ?? brand.handle}`, handle: brand.handle };
  if (brand.name) return { text: brand.name, handle: null };
  if (brand.username) return { text: `@${brand.username}`, handle: null };
  return null;
}

/** "@kilimofresh × @amina", or "@amina" alone when the brand has no name. */
export function partnershipLine(brand: PaidBrand, creatorHandle: string): string {
  const b = brandMention(brand);
  return b ? `${b.text} × @${creatorHandle}` : `@${creatorHandle}`;
}

/** The label's accessible name (AD-SPEC 2.1). */
export function partnershipAria(brand: PaidBrand, creatorHandle: string): string {
  const b = brandMention(brand);
  return b
    ? `Paid partnership between ${b.text} and @${creatorHandle}, booked on SokoSauti. About this label`
    : `Paid partnership with @${creatorHandle}, booked on SokoSauti. About this label`;
}

/** "Nov 2026": when the booking was confirmed, as the detail row and the sheet show it. */
export function bookedMonth(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "Africa/Nairobi",
  });
}

/** "3 Nov", with the year when it is not this year (AD-SPEC 2: dates). */
export function shortDate(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear =
    d.toLocaleDateString("en-GB", { year: "numeric", timeZone: "Africa/Nairobi" }) ===
    now.toLocaleDateString("en-GB", { year: "numeric", timeZone: "Africa/Nairobi" });
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "Africa/Nairobi",
  });
}
