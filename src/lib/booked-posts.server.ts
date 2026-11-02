// Booked posts on the server (AD-SPEC phase 1b): post_bookings (migration 0021) for the read paths,
// the delivery, the creator's delete, the withdraw outbox, the file release and the reconciles.
// Server-only.
//
// Everything here works before 0021 is applied. A missing table or function (isMissingSchema)
// turns the feature off: no verified label (a booked post's brand shows as a Brand deal, as the
// creator's own text would), booked posts are posted, delivered and deleted as before, and nothing
// is frozen. It is never an error on a flow that worked without it.
//
// Who writes post_bookings: create_booked_post and bind_booked_post (the booking, the brand, the
// files), recordDelivered and recordUnsent (the delivery), deleteOwnPost and the takedowns (why it
// was removed; the delete trigger stamps when), the withdraw outbox (notice_*), release_booked_files
// (files_released_at), and the push receiver and the Collabs reconcile (booking_state, paid_at,
// review_status, the brand's current names). Only with the service role: clients have no grant.
import type { SupabaseClient } from "@supabase/supabase-js";
import { UserFacingError } from "@/lib/userFacingError";

import { paidLabel, type BookedRow, type PaidBrand, type PaidLabel } from "@/lib/paidLabel";

export type DeliverableType = "photo" | "reel" | "video" | "post";
export type BookingState = "open" | "paid" | "refunded" | "cancelled";
export type DeliveryStatus = "pending" | "delivered" | "unsent" | "replaced" | "withdrawn";
export type ReviewStatus =
  | "none"
  | "pending_review"
  | "revision_requested"
  | "approved"
  | "launched"
  | "replaced"
  | "withdrawn";
export type RemovedReason = "creator" | "moderation" | "child_safety" | "unknown";

/** A post_bookings row, as the server reads it. */
export type PostBookingRow = {
  post_id: string;
  creator_id: string;
  booking_id: string;
  campaign_code: string;
  brand_name: string | null;
  brand_user_id: string | null;
  brand_username: string | null;
  brand_logo_url: string | null;
  content_type: DeliverableType;
  ends_at: string | null;
  booking_state: BookingState;
  paid_at: string | null;
  delivery_status: DeliveryStatus;
  deliverable_id: string | null;
  delivered_at: string | null;
  attempts: number;
  last_error: string | null;
  review_status: ReviewStatus;
  reviewed_at: string | null;
  verified_at: string;
  removed_at: string | null;
  removed_reason: RemovedReason | null;
  notice_sent_at: string | null;
  notice_attempts: number;
};

const ROW_COLUMNS =
  "post_id,creator_id,booking_id,campaign_code,brand_name,brand_user_id,brand_username,brand_logo_url," +
  "content_type,ends_at,booking_state,paid_at,delivery_status,deliverable_id,delivered_at,attempts," +
  "last_error,review_status,reviewed_at,verified_at,removed_at,removed_reason,notice_sent_at,notice_attempts";

/** Ids per `in` filter: a long list in one GET would pass the gateway's URL limit. */
const ID_BATCH = 100;

/** PostgREST and Postgres codes for a table, column or function that isn't there yet. */
const MISSING_CODES = new Set(["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"]);

/** True when an error says 0021 (or a later object it needs) is not applied. */
export function isMissingSchema(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code === "string" && MISSING_CODES.has(code)) return true;
  return (
    typeof message === "string" &&
    /could not find the (table|function)|(relation|function) .* does not exist/i.test(message)
  );
}

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  const m = e && typeof e === "object" ? (e as { message?: unknown }).message : null;
  return typeof m === "string" ? m : String(e);
}

// ---------------------------------------------------------------- refusals the creator sees

/** Why a booked post or a delivery was refused, in the create flow's terms (spec 5.8). */
export type BookingRefusalCode =
  | "unfunded"
  | "booking_closed"
  | "type_full"
  | "check_unreachable"
  | "bad_file";

/**
 * The messages the phone maps back to a code (classifyError in src/lib/upload/errors.ts): a server
 * function's error reaches it as its message only.
 */
export const REFUSAL_MESSAGE: Record<BookingRefusalCode, string> = {
  unfunded: "Brands must fund this campaign before you can upload.",
  booking_closed: "Uploads for this booking are closed. Nothing was posted.",
  type_full: "This booking already has every post of this kind it booked. Nothing was posted.",
  check_unreachable: "We couldn't check your booking. Nothing was posted. Try again in a minute.",
  bad_file: "This post uses a file that isn't yours.",
};

/** A booked post refused: its message crosses to the browser as written, with its code. */
export class BookingRefusal extends UserFacingError {
  declare readonly code: BookingRefusalCode;
  constructor(code: BookingRefusalCode, message: string = REFUSAL_MESSAGE[code]) {
    super(message, code);
    this.name = "BookingRefusal";
  }
}

/** A refusal from create_booked_post or bind_booked_post, by its exception text. */
function refusalFromSql(e: unknown): BookingRefusal | null {
  const msg = errorText(e);
  if (/type_full/.test(msg)) return new BookingRefusal("type_full");
  if (/foreign_media/.test(msg)) return new BookingRefusal("bad_file");
  if (/content_type_mismatch|post_already_booked|post_not_yours|post_not_found/.test(msg)) {
    return new BookingRefusal("booking_closed", "This post can't be delivered for this booking.");
  }
  return null;
}

// ---------------------------------------------------------------- reading

/**
 * The rows of these posts, by post id; null when post_bookings can't be read (0021 not applied, or
 * a failed read: logged). Callers then show no verified label.
 */
export async function readBookedRows(
  admin: SupabaseClient,
  postIds: string[],
): Promise<Map<string, PostBookingRow> | null> {
  const ids = Array.from(new Set(postIds.filter(Boolean)));
  const out = new Map<string, PostBookingRow>();
  for (let i = 0; i < ids.length; i += ID_BATCH) {
    const { data, error } = await admin
      .from("post_bookings")
      .select(ROW_COLUMNS)
      .in("post_id", ids.slice(i, i + ID_BATCH));
    if (error) {
      if (!isMissingSchema(error)) console.warn("[booked-posts] rows not read", error.message);
      return null;
    }
    for (const r of (data ?? []) as unknown as PostBookingRow[]) out.set(r.post_id, r);
  }
  return out;
}

/**
 * The SokoSauti Creators handles of these brands (SokoSauti user id → handle), for the "@brand"
 * link: a brand that signed in here (brand_identities). A suspended profile is not linked. A failed
 * read links nothing.
 */
export async function brandHandles(
  admin: SupabaseClient,
  brandUserIds: string[],
): Promise<Map<string, string>> {
  const ids = Array.from(new Set(brandUserIds.filter(Boolean)));
  const out = new Map<string, string>();
  if (!ids.length) return out;
  try {
    const { data: identities, error } = await admin
      .from("brand_identities")
      .select("sokosauti_brand_user_id,user_id")
      .in("sokosauti_brand_user_id", ids.slice(0, ID_BATCH));
    if (error) throw error;
    const byUser = new Map(
      ((identities ?? []) as Array<{ sokosauti_brand_user_id: string; user_id: string }>).map(
        (r) => [r.user_id, r.sokosauti_brand_user_id],
      ),
    );
    if (!byUser.size) return out;
    const { data: profiles, error: profileError } = await admin
      .from("profiles")
      .select("id,handle,disabled")
      .in("id", [...byUser.keys()]);
    if (profileError) throw profileError;
    const { suspendedIds } = await import("@/lib/reports.server");
    const suspended = await suspendedIds(admin, [...byUser.keys()]);
    for (const p of (profiles ?? []) as Array<{
      id: string;
      handle: string | null;
      disabled?: boolean;
    }>) {
      const brandId = byUser.get(p.id);
      if (brandId && p.handle && !p.disabled && !suspended.has(p.id)) out.set(brandId, p.handle);
    }
  } catch (e) {
    console.warn("[booked-posts] brand handles not read", errorText(e));
  }
  return out;
}

function asBookedRow(r: PostBookingRow): BookedRow {
  return {
    booking_state: r.booking_state,
    brand_name: r.brand_name,
    brand_username: r.brand_username,
    brand_user_id: r.brand_user_id,
    verified_at: r.verified_at,
  };
}

/** A brand name as compared with a booking's: trimmed, lower case, single spaces, no "@". */
function brandKey(name: string | null | undefined): string {
  return (name ?? "").trim().replace(/^@/, "").replace(/\s+/g, " ").toLowerCase();
}

/**
 * The brands each creator has SokoSauti bookings with (collab_escrow_state, written by SokoSauti's
 * escrow pushes): per creator, each brand key and whether one of its bookings is still standing
 * (not refunded or cancelled). A failed read knows nothing.
 */
async function bookingBrands(
  admin: SupabaseClient,
  creatorIds: string[],
): Promise<Map<string, Map<string, boolean>>> {
  const out = new Map<string, Map<string, boolean>>();
  const ids = Array.from(new Set(creatorIds.filter(Boolean)));
  try {
    for (let i = 0; i < ids.length; i += ID_BATCH) {
      const { data, error } = await admin
        .from("collab_escrow_state")
        .select("creator_id,brand_name,brand_company,escrow_status,booking_status")
        .in("creator_id", ids.slice(i, i + ID_BATCH));
      if (error) throw error;
      for (const r of (data ?? []) as Array<{
        creator_id: string | null;
        brand_name: string | null;
        brand_company: string | null;
        escrow_status: string | null;
        booking_status: string | null;
      }>) {
        if (!r.creator_id) continue;
        const standing =
          !["refunded", "cancelled"].includes(r.escrow_status ?? "") &&
          r.booking_status !== "cancelled";
        const brands = out.get(r.creator_id) ?? new Map<string, boolean>();
        for (const key of [brandKey(r.brand_company), brandKey(r.brand_name)]) {
          if (key) brands.set(key, (brands.get(key) ?? false) || standing);
        }
        // SokoSauti's "Brand" stands for a booking whose brand gave no name.
        brands.set("brand", (brands.get("brand") ?? false) || standing);
        out.set(r.creator_id, brands);
      }
    }
  } catch (e) {
    console.warn("[booked-posts] booking brands not read", errorText(e));
  }
  return out;
}

/** A post as labelsFor needs it: its creator from creator_id or the feed's creator join. */
export type LabelPost = {
  id: string;
  collab_brand: string | null;
  creator_id?: string | null;
  creator?: { id?: string | null } | null;
};

/**
 * Every post's label (paidLabel): booked from its post_bookings row, else a Brand deal from the
 * creator's own collab_brand, else none. A Brand deal whose brand is one the creator has a SokoSauti
 * booking with is marked fromBooking (a booked post made by an older build, before 0021, or not
 * bound yet: not the creator's own claim), and shows nothing once every such booking was refunded
 * or cancelled, as a booked post does.
 */
export async function labelsFor(
  admin: SupabaseClient,
  posts: LabelPost[],
): Promise<Map<string, PaidLabel>> {
  const rows =
    (await readBookedRows(
      admin,
      posts.map((p) => p.id),
    )) ?? new Map();
  const handles = await brandHandles(
    admin,
    [...rows.values()].map((r) => r.brand_user_id ?? "").filter(Boolean),
  );
  const creatorOf = (p: LabelPost) => p.creator_id ?? p.creator?.id ?? null;
  const unbound = posts.filter((p) => !rows.has(p.id) && p.collab_brand?.trim() && creatorOf(p));
  const brands = unbound.length
    ? await bookingBrands(
        admin,
        unbound.map((p) => creatorOf(p)!),
      )
    : new Map<string, Map<string, boolean>>();
  const out = new Map<string, PaidLabel>();
  for (const p of posts) {
    const row = rows.get(p.id);
    const label = paidLabel(
      p.collab_brand,
      row ? asBookedRow(row) : null,
      row?.brand_user_id ? handles.get(row.brand_user_id) : null,
    );
    const standing =
      label?.kind === "deal"
        ? brands.get(creatorOf(p) ?? "")?.get(brandKey(label.brand))
        : undefined;
    if (label?.kind === "deal" && standing !== undefined) {
      out.set(p.id, standing ? { ...label, fromBooking: true } : null);
    } else {
      out.set(p.id, label);
    }
  }
  return out;
}

/** What the owner sees about their own booked post (Account grid, delete dialog, Collabs). */
export type OwnerBooking = {
  campaignCode: string;
  bookingId: string;
  /** As fans see it: `handle` is set when the brand has a profile here (labelsFor's rule). */
  brand: PaidBrand;
  contentType: DeliverableType;
  bookingState: BookingState;
  deliveryStatus: DeliveryStatus;
  reviewStatus: ReviewStatus;
  deliveredAt: string | null;
  reviewedAt: string | null;
  paidAt: string | null;
  endsAt: string | null;
  /**
   * The brand ad licence the creator agreed to for this booking (bookings.list ad_terms), with
   * whether they have been paid; only refreshOwnerBooking fills it.
   */
  adLicence?: { months: number; paid: boolean } | null;
};

/** The owner's view of their booked posts, by post id; empty when it can't be read. */
export async function ownerBookings(
  admin: SupabaseClient,
  userId: string,
  postIds: string[],
): Promise<Map<string, OwnerBooking>> {
  const rows = (await readBookedRows(admin, postIds)) ?? new Map<string, PostBookingRow>();
  const mine = [...rows.values()].filter((r) => r.creator_id === userId);
  const handles = await brandHandles(admin, mine.map((r) => r.brand_user_id ?? "").filter(Boolean));
  const out = new Map<string, OwnerBooking>();
  for (const r of mine) {
    out.set(r.post_id, {
      campaignCode: r.campaign_code,
      bookingId: r.booking_id,
      brand: {
        username: r.brand_username,
        name: r.brand_name,
        handle: (r.brand_user_id ? handles.get(r.brand_user_id) : null) ?? null,
      },
      contentType: r.content_type,
      bookingState: r.booking_state,
      deliveryStatus: r.delivery_status,
      reviewStatus: r.review_status,
      deliveredAt: r.delivered_at,
      reviewedAt: r.reviewed_at,
      paidAt: r.paid_at,
      endsAt: r.ends_at,
    });
  }
  return out;
}

// ---------------------------------------------------------------- creating and binding

/** What deliverable.check told us about the booking: the brand and the slots. */
export type CheckedBooking = {
  bookingId: string;
  campaignCode: string;
  endsAt: string | null;
  brand: {
    user_id: string | null;
    username: string | null;
    business_name: string | null;
    logo_url: string | null;
  };
  /** Free slots of the format: booked - active + sent back (a new one replaces the oldest). */
  slotsLeft: number;
};

function brandArgs(b: CheckedBooking) {
  return {
    p_brand_name: b.brand.business_name,
    p_brand_user_id: b.brand.user_id,
    p_brand_username: b.brand.username,
    p_brand_logo_url: b.brand.logo_url,
    p_ends_at: b.endsAt,
  };
}

/**
 * create_booked_post: the post and its row together. Null when the function isn't there (0021 not
 * applied): the caller posts the plain way. Throws a BookingRefusal for the refusals.
 */
export async function createBookedPost(
  admin: SupabaseClient,
  post: Record<string, unknown> & { id: string; creator_id: string },
  booking: CheckedBooking,
  contentType: DeliverableType,
): Promise<{ id: string; duplicate: boolean } | null> {
  const { data, error } = await admin.rpc("create_booked_post", {
    p_post: post,
    p_booking_id: booking.bookingId,
    p_campaign_code: booking.campaignCode,
    p_content_type: contentType,
    p_slots_left: booking.slotsLeft,
    ...brandArgs(booking),
  });
  if (error) {
    if (isMissingSchema(error)) return null;
    throw refusalFromSql(error) ?? error;
  }
  const answer = (data ?? {}) as { post_id?: string; duplicate?: boolean };
  return { id: answer.post_id ?? post.id, duplicate: answer.duplicate === true };
}

/**
 * bind_booked_post: a post made without its row. `slotsLeft` null skips the count (SokoSauti
 * already holds the delivery). Null when the function isn't there.
 */
export async function bindBookedPost(
  admin: SupabaseClient,
  args: {
    postId: string;
    creatorId: string;
    contentType: DeliverableType;
    booking: CheckedBooking;
    countSlots: boolean;
  },
): Promise<{ duplicate: boolean } | null> {
  const { data, error } = await admin.rpc("bind_booked_post", {
    p_post_id: args.postId,
    p_creator_id: args.creatorId,
    p_booking_id: args.booking.bookingId,
    p_campaign_code: args.booking.campaignCode,
    p_content_type: args.contentType,
    p_slots_left: args.countSlots ? args.booking.slotsLeft : null,
    ...brandArgs(args.booking),
  });
  if (error) {
    if (isMissingSchema(error)) return null;
    throw refusalFromSql(error) ?? error;
  }
  return { duplicate: (data as { duplicate?: boolean } | null)?.duplicate === true };
}

// ---------------------------------------------------------------- delivering

/** The relay's deliverable status, as review_status keeps it ('rejected' is an old name for sent back). */
export function reviewStatusOf(status: unknown): ReviewStatus | null {
  switch (status) {
    case "pending_review":
    case "revision_requested":
    case "approved":
    case "launched":
    case "replaced":
    case "withdrawn":
      return status;
    case "rejected":
      return "revision_requested";
    default:
      return null;
  }
}

/** The delivery's own status for a review status SokoSauti reported. */
function deliveryFor(review: ReviewStatus, current: DeliveryStatus): DeliveryStatus {
  if (review === "replaced") return "replaced";
  if (review === "withdrawn") return "withdrawn";
  return current === "replaced" || current === "withdrawn" ? current : "delivered";
}

/**
 * The relay accepted the delivery (deliverable.publish v2): the row is delivered, with the
 * deliverable it made; a sent-back post it replaced is marked replaced. A post deleted while the
 * delivery was on its way gets its withdraw sent again.
 */
export async function recordDelivered(
  admin: SupabaseClient,
  row: PostBookingRow,
  answer: unknown,
): Promise<void> {
  const a = (answer && typeof answer === "object" ? answer : {}) as Record<string, unknown>;
  const deliverable = (
    a.deliverable && typeof a.deliverable === "object" ? a.deliverable : {}
  ) as Record<string, unknown>;
  const review = reviewStatusOf(deliverable.status) ?? "pending_review";
  const now = new Date().toISOString();
  try {
    const { error } = await admin
      .from("post_bookings")
      .update({
        delivery_status: deliveryFor(review, row.delivery_status),
        deliverable_id: typeof deliverable.id === "string" ? deliverable.id : row.deliverable_id,
        delivered_at: row.delivered_at ?? now,
        review_status: review,
        attempts: (row.attempts ?? 0) + 1,
        last_error: null,
        updated_at: now,
        ...(row.removed_at ? { notice_sent_at: null } : {}),
      })
      .eq("post_id", row.post_id);
    if (error) throw error;
    const replaced =
      a.replaced && typeof a.replaced === "object" ? (a.replaced as Record<string, unknown>) : null;
    if (replaced && typeof replaced.source_post_id === "string") {
      await admin
        .from("post_bookings")
        .update({ delivery_status: "replaced", review_status: "replaced", updated_at: now })
        .eq("post_id", replaced.source_post_id)
        .eq("creator_id", row.creator_id);
    }
  } catch (e) {
    // The delivery happened; the Collabs reconcile records it from bookings.list.
    console.error("[booked-posts] delivery not recorded", row.post_id, errorText(e));
  }
}

/** The relay refused or didn't answer: the post is live but not sent (Send again). */
export async function recordUnsent(
  admin: SupabaseClient,
  row: PostBookingRow,
  error: unknown,
): Promise<void> {
  try {
    await admin
      .from("post_bookings")
      .update({
        delivery_status: "unsent",
        attempts: (row.attempts ?? 0) + 1,
        last_error: errorText(error).slice(0, 300),
        updated_at: new Date().toISOString(),
      })
      .eq("post_id", row.post_id)
      .in("delivery_status", ["pending", "unsent"]);
  } catch (e) {
    console.error("[booked-posts] unsent not recorded", row.post_id, errorText(e));
  }
}

// ---------------------------------------------------------------- deleting and withdrawing

/** relay deliverable.withdraw: the deliverable's status after it, or not_found (done all the same). */
export type WithdrawResult =
  | { status: "ok"; deliverableStatus: ReviewStatus | null }
  | { status: "not_found" };
export type Withdraw = (
  creatorId: string,
  postId: string,
  reason: "creator" | "moderation",
  childSafety: boolean,
) => Promise<WithdrawResult>;

/** What happened to a booked post the creator deleted, for the toast (AD-SPEC 2.4, O3). */
export type DeleteOutcome =
  /**
   * Not a booked post (or 0021 not applied): deleted as before. `gone`: it was already deleted (on
   * another device, or by a moderator), which counts as done (create-v3 3.6).
   */
  | { booked: false; gone?: true }
  /**
   * Before approval: withdrawn from the booking. The slot reopens while the booking is open and not
   * past its end (bookingState and endsAt; null when this app doesn't know the booking). `sentBack`:
   * the brand had asked for changes, so the slot was open already and deleting reopened nothing.
   */
  | {
      booked: true;
      outcome: "withdrawn";
      brand: PaidBrand;
      bookingState: BookingState | null;
      endsAt: string | null;
      sentBack: boolean;
    }
  /** After approval: the post goes; the brand can still save and run the version it approved. */
  | { booked: true; outcome: "kept"; brand: PaidBrand }
  /** Never reached the brand, or the booking was refunded: nothing to tell. */
  | { booked: true; outcome: "none"; brand: PaidBrand }
  /** SokoSauti didn't answer: the withdraw is sent within 10 minutes. */
  | { booked: true; outcome: "pending"; brand: PaidBrand };

const WITHDRAW_TIMEOUT_MS = 4000;

/** The review states SokoSauti keeps no delivery of once it answers not_found (licence v2). */
const UNAPPROVED_REVIEW = new Set<ReviewStatus>(["pending_review", "revision_requested"]);

/**
 * Marks a confirmed withdraw: notice sent, and the review status SokoSauti answered. A not_found for
 * a post that was in review or sent back (`before`) means SokoSauti holds no delivery of it any
 * more: it is recorded withdrawn, so release_booked_files lets its files go at once instead of 30
 * days after the payout (licence v2: nothing of a version the brand didn't approve is kept).
 */
async function recordWithdrawn(
  admin: SupabaseClient,
  postId: string,
  result: WithdrawResult,
  before: ReviewStatus | null,
): Promise<void> {
  const review =
    result.status === "ok"
      ? result.deliverableStatus
      : before && UNAPPROVED_REVIEW.has(before)
        ? "withdrawn"
        : null;
  await admin
    .from("post_bookings")
    .update({
      notice_sent_at: new Date().toISOString(),
      ...(review
        ? { review_status: review, delivery_status: deliveryFor(review, "delivered") }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("post_id", postId);
}

/** What deletePost throws when it can't tell whether the post is booked: nothing was deleted. */
export const DELETE_RETRY = "Couldn't delete this post. Try again.";

/** What deleteOwnPost throws for a suspended account (the code 0019's delete guard raises). */
export const ACCOUNT_SUSPENDED = "account_suspended";

/**
 * A suspended account deletes nothing (0019: nothing escapes the evidence copy). Its own session
 * meets reject_suspended_delete, but a booked post is deleted with the service role, which that
 * guard doesn't see, so the caller is checked here first (create-v3 3.6). A lookup that fails
 * refuses too, as DELETE_RETRY: the creator tries again.
 */
async function refuseSuspendedDelete(admin: SupabaseClient, userId: string): Promise<void> {
  const { suspendedIdsStrict } = await import("@/lib/reports.server");
  let suspended: boolean;
  try {
    suspended = (await suspendedIdsStrict(admin, [userId])).has(userId);
  } catch (e) {
    console.warn("[booked-posts] suspension not checked for a delete", userId, errorText(e));
    throw new Error(DELETE_RETRY);
  }
  if (suspended) throw new Error(ACCOUNT_SUSPENDED);
}

/** The guard of a live booked post refused the creator's own delete (0021, 42501). */
function isBookedLock(error: unknown): boolean {
  return /booked_post_locked/.test(errorText(error));
}

/**
 * The post's row for a delete: null when it has none or 0021 isn't applied. Any other failed read
 * throws DELETE_RETRY: deleting it as a plain post would meet the delete guard (O3: never refused).
 */
async function rowForDelete(admin: SupabaseClient, postId: string): Promise<PostBookingRow | null> {
  const { data, error } = await admin
    .from("post_bookings")
    .select(ROW_COLUMNS)
    .eq("post_id", postId)
    .maybeSingle();
  if (error) {
    if (isMissingSchema(error)) return null;
    console.warn("[booked-posts] row not read for a delete", postId, error.message);
    throw new Error(DELETE_RETRY);
  }
  return (data as unknown as PostBookingRow | null) ?? null;
}

/** relay deliverable.withdraw within WITHDRAW_TIMEOUT_MS; throws on a failure or the timeout. */
async function withdrawSoon(
  withdraw: Withdraw,
  userId: string,
  postId: string,
): Promise<WithdrawResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      withdraw(userId, postId, "creator", false),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("withdraw timed out")), WITHDRAW_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The creator deletes their own post (deletePost). Never refused (O3): a booked post is deleted with
 * the service role after recording why (the delete trigger refuses the creator's own session for a
 * live booked post), then SokoSauti is told at once; if it doesn't answer, the outbox tells it
 * within 10 minutes. Before approval the delivery is withdrawn and the slot reopens (a sent-back
 * post's slot was open already); after it, the post goes and the brand can still save and run the
 * version it approved. Any other post is deleted as before, with the
 * creator's own session; when it names a brand, SokoSauti is still asked to withdraw it, since it
 * may hold a delivery of a post with no row here (made before 0021, or delivered by an older build
 * and not bound yet). A suspended account is refused before anything else (ACCOUNT_SUSPENDED); a
 * post that is already gone answers `gone`; someone else's post is refused.
 */
export async function deleteOwnPost(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  postId: string,
  withdraw: Withdraw,
): Promise<DeleteOutcome> {
  await refuseSuspendedDelete(admin, userId);
  const { data: post, error: readError } = await admin
    .from("posts")
    .select("id,creator_id,collab_brand")
    .eq("id", postId)
    .maybeSingle();
  if (readError) throw readError;
  if (!post) return { booked: false, gone: true };
  if ((post as { creator_id: string }).creator_id !== userId)
    throw new UserFacingError("Not authorized", "forbidden");

  let row = await rowForDelete(admin, postId);
  if (!row || row.removed_at) {
    const { error } = await supabase.from("posts").delete().eq("id", postId);
    if (!error) {
      return await withdrawUnbound(withdraw, userId, postId, (post as PostBrand).collab_brand);
    }
    if (!isBookedLock(error)) throw error;
    // Bound meanwhile (a Collabs backfill): deleted the booked way below.
    row = await rowForDelete(admin, postId);
    if (!row || row.removed_at) throw new Error(DELETE_RETRY);
  }

  const brand: PaidBrand = { username: row.brand_username, name: row.brand_name, handle: null };
  const { error: markError } = await admin
    .from("post_bookings")
    .update({ removed_reason: "creator", updated_at: new Date().toISOString() })
    .eq("post_id", postId)
    .is("removed_reason", null);
  if (markError) throw markError;
  const { error: deleteError } = await admin.from("posts").delete().eq("id", postId);
  if (deleteError) throw deleteError;

  // A refunded or cancelled booking, or a post that never reached SokoSauti and isn't on its way:
  // the outbox still confirms it, but there is nothing to say.
  const settled = row.booking_state === "refunded" || row.booking_state === "cancelled";
  let result: WithdrawResult;
  try {
    result = await withdrawSoon(withdraw, userId, postId);
  } catch (e) {
    console.warn("[booked-posts] withdraw left to the outbox", postId, errorText(e));
    return { booked: true, outcome: settled ? "none" : "pending", brand };
  }
  try {
    await recordWithdrawn(admin, postId, result, row.review_status);
  } catch (e) {
    console.error("[booked-posts] withdraw not recorded", postId, errorText(e));
  }
  if (result.status === "not_found" || settled) return { booked: true, outcome: "none", brand };
  const status = result.deliverableStatus;
  if (status === "approved" || status === "launched")
    return { booked: true, outcome: "kept", brand };
  if (status === "withdrawn") {
    return {
      booked: true,
      outcome: "withdrawn",
      brand,
      bookingState: row.booking_state,
      endsAt: row.ends_at,
      sentBack: row.review_status === "revision_requested",
    };
  }
  return { booked: true, outcome: "none", brand };
}

type PostBrand = { collab_brand: string | null };

/**
 * A deleted post with no row here that names a brand: SokoSauti withdraws a delivery it holds of it
 * (by source_post_id) and answers not_found otherwise. Best effort and not retried (there is no row
 * for the outbox): a failure leaves the delete as it was.
 */
async function withdrawUnbound(
  withdraw: Withdraw,
  userId: string,
  postId: string,
  collabBrand: string | null,
): Promise<DeleteOutcome> {
  const name = collabBrand?.trim();
  if (!name) return { booked: false };
  let result: WithdrawResult;
  try {
    result = await withdrawSoon(withdraw, userId, postId);
  } catch (e) {
    console.warn("[booked-posts] withdraw of an unbound post not sent", postId, errorText(e));
    return { booked: false };
  }
  if (result.status === "not_found") return { booked: false };
  const brand: PaidBrand = { username: null, name, handle: null };
  const status = result.deliverableStatus;
  if (status === "approved" || status === "launched") {
    return { booked: true, outcome: "kept", brand };
  }
  if (status === "withdrawn") {
    return {
      booked: true,
      outcome: "withdrawn",
      brand,
      bookingState: null,
      endsAt: null,
      sentBack: false,
    };
  }
  return { booked: true, outcome: "none", brand };
}

/**
 * Rows a run of the outbox takes, and the quick attempts (every 10 minutes) after which a row is
 * tried once an hour (OUTBOX_SLOW_MS) and each failure logged as an error: a withdraw, which may
 * carry a child-safety removal, is never given up.
 */
export const OUTBOX_BATCH = 20;
export const OUTBOX_MAX_ATTEMPTS = 10;
export const OUTBOX_SLOW_MS = 3_600_000;

export type OutboxResult = { sent: number; failed: number };

/**
 * The withdraw outbox (/api/public/storage-cleanup, every 10 minutes): every deleted booked post
 * SokoSauti hasn't confirmed is withdrawn, with the reason recorded (unknown is sent as the
 * creator's). A 2xx or a 404 confirms it; anything else counts an attempt.
 */
export async function runWithdrawOutbox(
  admin: SupabaseClient,
  withdraw: Withdraw,
): Promise<OutboxResult> {
  const slowSince = new Date(Date.now() - OUTBOX_SLOW_MS).toISOString();
  const { data, error } = await admin
    .from("post_bookings")
    .select("post_id,creator_id,removed_reason,notice_attempts,review_status")
    .not("removed_at", "is", null)
    .is("notice_sent_at", null)
    .or(`notice_attempts.lt.${OUTBOX_MAX_ATTEMPTS},updated_at.lt.${slowSince}`)
    .order("removed_at", { ascending: true })
    .limit(OUTBOX_BATCH);
  if (error) {
    if (isMissingSchema(error)) return { sent: 0, failed: 0 };
    throw error;
  }
  const result: OutboxResult = { sent: 0, failed: 0 };
  for (const r of (data ?? []) as Array<
    Pick<
      PostBookingRow,
      "post_id" | "creator_id" | "removed_reason" | "notice_attempts" | "review_status"
    >
  >) {
    const moderated = r.removed_reason === "moderation" || r.removed_reason === "child_safety";
    try {
      const answer = await withdraw(
        r.creator_id,
        r.post_id,
        moderated ? "moderation" : "creator",
        r.removed_reason === "child_safety",
      );
      await recordWithdrawn(admin, r.post_id, answer, r.review_status ?? null);
      result.sent += 1;
    } catch (e) {
      if ((r.notice_attempts ?? 0) + 1 >= OUTBOX_MAX_ATTEMPTS) {
        console.error(
          "[booked-posts] ALERT withdraw still not taken after every quick try (hourly now)",
          r.post_id,
          r.removed_reason,
          errorText(e),
        );
      }
      await admin
        .from("post_bookings")
        .update({
          notice_attempts: (r.notice_attempts ?? 0) + 1,
          last_error: errorText(e).slice(0, 300),
          updated_at: new Date().toISOString(),
        })
        .eq("post_id", r.post_id);
      result.failed += 1;
    }
  }
  return result;
}

/** Deliveries the release step takes a run. */
export const RELEASE_BATCH = 50;

/**
 * One run of the release step (release_booked_files_detail, migration 0026): what it released, and
 * what it kept.
 */
export type ReleaseResult = {
  /** Deliveries whose files were queued this run, in all. */
  released: number;
  /** Of those: settled by 0021 and 0023's rules (withdrawn, refunded, the brand's copy made...). */
  settled: number;
  /** Of those: approved files whose licence ended early (suspension, refund, moderator; D7). */
  licenceEnded: number;
  /** Of those: approved files whose 12-month rights window is over (D7). */
  rightsEnded: number;
  /** Due, but a report or a brand copy being made still holds the files. */
  held: number;
  /** Approved files the creator deleted, kept for the brand until its window ends (D7). */
  waiting: number;
  /** Due and held by nothing, left for the next run (the per-run limit). */
  backlog: number;
};

export function noRelease(): ReleaseResult {
  return {
    released: 0,
    settled: 0,
    licenceEnded: 0,
    rightsEnded: 0,
    held: 0,
    waiting: 0,
    backlog: 0,
  };
}

function count(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

/** release_booked_files_detail's jsonb answer; a missing or odd count reads as 0. */
export function releaseResultOf(data: unknown): ReleaseResult {
  const d = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  return {
    released: count(d.released),
    settled: count(d.settled),
    licenceEnded: count(d.licence_ended),
    rightsEnded: count(d.rights_ended),
    held: count(d.held),
    waiting: count(d.waiting),
    backlog: count(d.backlog),
  };
}

/** PostgREST doesn't have the function (its migration isn't applied), not a call that failed. */
function functionMissing(error: unknown, name: string): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  const text = typeof message === "string" ? message : "";
  return (
    (code === "PGRST202" || code === "42883" || /could not find the function/i.test(text)) &&
    text.includes(name)
  );
}

/**
 * The release step (AD-SPEC 4.5, step 3, with owner decision D7): settled deliveries' files, and
 * the files of approved posts the creator deleted once the brand's rights end, queued for removal,
 * unless a report or a copy being made holds them (migration 0026). Before 0026 it is 0021/0023's
 * step, which keeps every approved post's files, and counts what it released as settled; before
 * 0021, nothing. A failure of the step itself throws (the caller logs it), never the older step.
 */
export async function releaseBookedFiles(admin: SupabaseClient): Promise<ReleaseResult> {
  const detail = await admin.rpc("release_booked_files_detail", { p_limit: RELEASE_BATCH });
  if (!detail.error) return releaseResultOf(detail.data);
  if (!functionMissing(detail.error, "release_booked_files_detail")) throw detail.error;
  const { data, error } = await admin.rpc("release_booked_files", { p_limit: RELEASE_BATCH });
  if (error) {
    if (isMissingSchema(error)) return noRelease();
    throw error;
  }
  const released = typeof data === "number" ? data : 0;
  return { ...noRelease(), released, settled: released };
}

/**
 * The paths among these that must stay in storage (a booked post holds them); an empty set when
 * 0021 isn't applied. Throws on any other failure, so the cleanup worker keeps its rows.
 */
export async function frozenPaths(admin: SupabaseClient, paths: string[]): Promise<Set<string>> {
  if (!paths.length) return new Set();
  const { data, error } = await admin.rpc("frozen_booked_media", { p_names: paths });
  if (error) {
    if (isMissingSchema(error)) return new Set();
    throw error;
  }
  return new Set(Array.isArray(data) ? (data as string[]) : []);
}

/**
 * A moderator removes posts (one reported post, or every post of a suspended account): the reason
 * is recorded before the rows go, so the outbox sends a moderation withdraw (child_safety for a
 * child-safety report) and the files are never frozen. Best effort: a failure is logged and the
 * takedown goes on (the delete trigger then records 'unknown', sent as the creator's).
 */
export async function markRemovedByModeration(
  admin: SupabaseClient,
  target: { postId: string } | { creatorId: string },
  childSafety: boolean,
): Promise<void> {
  try {
    let q = admin
      .from("post_bookings")
      .update({
        removed_reason: childSafety ? "child_safety" : "moderation",
        updated_at: new Date().toISOString(),
      })
      .is("removed_at", null);
    q = "postId" in target ? q.eq("post_id", target.postId) : q.eq("creator_id", target.creatorId);
    const { error } = await q;
    if (error && !isMissingSchema(error)) throw error;
  } catch (e) {
    console.error("[booked-posts] moderation reason not recorded", errorText(e));
  }
}

// ---------------------------------------------------------------- the booking's state

/** A pushed lifecycle event's effect on the label (design:trust 7). */
export function bookingStateFor(event: string): "paid" | "refunded" | "cancelled" | null {
  switch (event) {
    case "escrow.released":
      return "paid";
    case "escrow.refunded":
    case "escrow.refund_completed":
      return "refunded";
    case "booking.cancelled":
      return "cancelled";
    default:
      return null;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The push receiver (directory-collab.server.ts): a released escrow makes the booking's open posts
 * paid; a refund or a cancellation takes their label away. `ref` is the booking id or its campaign
 * code. Never fails the delivery: logged.
 */
export async function applyBookingEvent(
  admin: SupabaseClient,
  ref: string,
  event: string,
): Promise<void> {
  const state = bookingStateFor(event);
  if (!state) return;
  try {
    const now = new Date().toISOString();
    let q = admin
      .from("post_bookings")
      .update({
        booking_state: state,
        ...(state === "paid" ? { paid_at: now } : {}),
        updated_at: now,
      })
      .eq("booking_state", "open");
    q = UUID_RE.test(ref)
      ? q.eq("booking_id", ref.toLowerCase())
      : q.eq("campaign_code", ref.trim().toUpperCase());
    const { error } = await q;
    if (error && !isMissingSchema(error)) throw error;
  } catch (e) {
    console.error("[booked-posts] booking state not applied", ref, event, errorText(e));
  }
}

type RelayBooking = Record<string, unknown>;

function relayBrand(b: RelayBooking): CheckedBooking["brand"] | null {
  const brand =
    b.brand && typeof b.brand === "object" ? (b.brand as Record<string, unknown>) : null;
  if (!brand) return null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return {
    user_id: str(brand.user_id),
    username: str(brand.username)?.toLowerCase() ?? null,
    business_name: str(brand.business_name),
    logo_url: str(brand.logo_url),
  };
}

function bookingStateOf(b: RelayBooking): BookingState | null {
  const escrow = String(b.escrow_status ?? "");
  if (escrow === "released") return "paid";
  if (escrow === "refunded") return "refunded";
  if (escrow === "cancelled" || b.status === "cancelled") return "cancelled";
  return null;
}

/** Backfills a reconcile makes at most per call (each is one bind). */
const BACKFILL_PER_CALL = 10;

/**
 * The Collabs reconcile (listBookingsForUser, design:trust 8 and AD-SPEC 1.3): from the relay's
 * bookings.list it heals what a lost push or answer left behind. Per booked post: the booking's
 * state (paid, refunded, cancelled), the brand's current names, and the review status SokoSauti
 * holds (delivered_posts), which also marks a post "unsent" by a lost answer as delivered. A post
 * SokoSauti holds by its id but that has no row here (delivered by the build before this one, or
 * before 0021) is bound. Never fails the caller: logged.
 */
export async function reconcileBookedPosts(
  admin: SupabaseClient,
  userId: string,
  bookings: unknown,
): Promise<void> {
  if (!Array.isArray(bookings)) return;
  try {
    const { data, error } = await admin
      .from("post_bookings")
      .select(ROW_COLUMNS)
      .eq("creator_id", userId);
    if (error) {
      if (!isMissingSchema(error)) console.warn("[booked-posts] reconcile not read", error.message);
      return;
    }
    const rows = new Map(((data ?? []) as unknown as PostBookingRow[]).map((r) => [r.post_id, r]));
    const now = new Date().toISOString();
    let backfills = 0;
    for (const raw of bookings) {
      if (!raw || typeof raw !== "object" || typeof (raw as RelayBooking).id !== "string") continue;
      const b = raw as RelayBooking;
      const bookingId = String(b.id).toLowerCase();
      const state = bookingStateOf(b);
      const brand = relayBrand(b);
      const delivered = Array.isArray(b.delivered_posts)
        ? (b.delivered_posts as Array<Record<string, unknown>>)
        : [];
      const deliveredByPost = new Map(
        delivered
          .filter((d) => typeof d.source_post_id === "string")
          .map((d) => [String(d.source_post_id).toLowerCase(), d]),
      );

      // Posts SokoSauti holds that have no row here: bound as already delivered. One it knows was
      // removed, or withdrawn, is left alone.
      for (const [postId, d] of deliveredByPost) {
        if (rows.has(postId) || backfills >= BACKFILL_PER_CALL || !brand) continue;
        if (d.post_removed_at || d.status === "withdrawn") continue;
        const contentType = String(d.content_type ?? "");
        if (!["photo", "reel", "video", "post"].includes(contentType)) continue;
        backfills += 1;
        try {
          const bound = await bindBookedPost(admin, {
            postId,
            creatorId: userId,
            contentType: contentType as DeliverableType,
            countSlots: false,
            booking: {
              bookingId,
              campaignCode: `SS-${bookingId.slice(0, 8).toUpperCase()}`,
              endsAt: null,
              brand,
              slotsLeft: 0,
            },
          });
          if (!bound) return; // 0021 not applied
          const fresh = await readBookedRows(admin, [postId]);
          const row = fresh?.get(postId);
          if (row) rows.set(postId, row);
        } catch (e) {
          // Not this creator's post any more, deleted, or a file outside their folder: left as is.
          console.warn("[booked-posts] backfill skipped", postId, errorText(e));
        }
      }

      for (const row of rows.values()) {
        if (row.booking_id !== bookingId) continue;
        const patch: Record<string, unknown> = {};
        if (state && row.booking_state === "open") {
          patch.booking_state = state;
          if (state === "paid") patch.paid_at = now;
        }
        if (brand) {
          const name = brand.business_name ? brand.business_name.slice(0, 80) : null;
          const username =
            brand.username && /^[a-z0-9_]{3,30}$/.test(brand.username) ? brand.username : null;
          const logo =
            brand.logo_url && /^https:\/\//.test(brand.logo_url) && brand.logo_url.length <= 1000
              ? brand.logo_url
              : null;
          if (name !== row.brand_name) patch.brand_name = name;
          if (username !== row.brand_username) patch.brand_username = username;
          if (logo !== row.brand_logo_url) patch.brand_logo_url = logo;
        }
        const d = deliveredByPost.get(row.post_id);
        const review = d ? reviewStatusOf(d.status) : null;
        if (d && review) {
          if (review !== row.review_status) patch.review_status = review;
          const reviewedAt = typeof d.approved_at === "string" ? d.approved_at : null;
          if (reviewedAt && reviewedAt !== row.reviewed_at) patch.reviewed_at = reviewedAt;
          if (typeof d.deliverable_id === "string" && !row.deliverable_id)
            patch.deliverable_id = d.deliverable_id;
          const delivery = deliveryFor(review, row.delivery_status);
          if (delivery !== row.delivery_status) patch.delivery_status = delivery;
          if (!row.delivered_at) patch.delivered_at = now;
        }
        if (!Object.keys(patch).length) continue;
        const { error: updateError } = await admin
          .from("post_bookings")
          .update({ ...patch, updated_at: now })
          .eq("post_id", row.post_id);
        if (updateError)
          console.warn("[booked-posts] reconcile not saved", row.post_id, updateError.message);
      }
    }
  } catch (e) {
    console.error("[booked-posts] reconcile failed", errorText(e));
  }
}

/** How long the delete dialog waits for bookings.list before it says what it can't know. */
export const REFRESH_TIMEOUT_MS = 5000;

/** The licence a booking carries that the creator agreed to (bookings.list ad_terms), or null. */
function acceptedLicence(b: RelayBooking): { months: number; paid: boolean } | null {
  const t =
    b.ad_terms && typeof b.ad_terms === "object" ? (b.ad_terms as Record<string, unknown>) : null;
  if (!t || typeof t.creator_accepted_at !== "string" || !t.creator_accepted_at) return null;
  const months = t.months;
  if (typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > 60) {
    return null;
  }
  const payout =
    b.payout && typeof b.payout === "object" ? (b.payout as Record<string, unknown>) : null;
  return { months, paid: payout?.status === "paid" };
}

/**
 * The delete dialog's view of one booked post, as SokoSauti holds it now (AD-SPEC 2.4, O3).
 * post_bookings learns a brand's review only from the Collabs reconcile (SokoSauti pushes no review
 * event), so the row can say "waiting" for a post the brand approved. This asks bookings.list (which
 * also runs the reconcile) and takes the review status and the booking's state from its answer.
 * `fresh` is false when SokoSauti didn't answer in time or doesn't list the post: the dialog then
 * says what it can't know instead of guessing. Never throws.
 */
export async function refreshOwnerBooking(
  admin: SupabaseClient,
  userId: string,
  postId: string,
  listBookings: (userId: string) => Promise<unknown>,
): Promise<{ booking: OwnerBooking | null; fresh: boolean }> {
  const before = (await ownerBookings(admin, userId, [postId])).get(postId) ?? null;
  if (!before || before.bookingState === "refunded" || before.bookingState === "cancelled") {
    return { booking: before, fresh: true };
  }
  let answer: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    answer = await Promise.race([
      listBookings(userId),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("bookings.list timed out")), REFRESH_TIMEOUT_MS);
      }),
    ]);
  } catch (e) {
    console.warn("[booked-posts] delete dialog not refreshed", postId, errorText(e));
    return { booking: before, fresh: false };
  } finally {
    clearTimeout(timer);
  }
  const bookings =
    answer && typeof answer === "object" && Array.isArray((answer as RelayBooking).bookings)
      ? ((answer as RelayBooking).bookings as unknown[])
      : [];
  const b = bookings.find(
    (x): x is RelayBooking =>
      !!x &&
      typeof x === "object" &&
      String((x as RelayBooking).id ?? "").toLowerCase() === before.bookingId,
  );
  if (!b) return { booking: before, fresh: false };
  const after = (await ownerBookings(admin, userId, [postId])).get(postId) ?? before;
  const state = bookingStateOf(b);
  const d = (Array.isArray(b.delivered_posts) ? (b.delivered_posts as RelayBooking[]) : []).find(
    (x) => String(x?.source_post_id ?? "").toLowerCase() === postId.toLowerCase(),
  );
  const review = d ? reviewStatusOf(d.status) : null;
  const booking: OwnerBooking = {
    ...after,
    bookingState: after.bookingState === "open" && state ? state : after.bookingState,
    reviewStatus: review ?? after.reviewStatus,
    deliveryStatus: review ? deliveryFor(review, after.deliveryStatus) : after.deliveryStatus,
    adLicence: acceptedLicence(b),
  };
  // SokoSauti holds no delivery of this post: certain only for one this app never sent.
  const fresh = !!review || (after.reviewStatus === "none" && after.deliveryStatus !== "delivered");
  return { booking, fresh };
}
