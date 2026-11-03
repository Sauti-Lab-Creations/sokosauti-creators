import type { SupabaseClient } from "@supabase/supabase-js";

import {
  BookingRefusal,
  reviewStatusOf,
  type CheckedBooking,
  type DeliverableType,
  type PostBookingRow,
  type Withdraw,
} from "@/lib/booked-posts.server";
import { LICENCE_REQUIRED, SHEET_CHANGED, TERMS_OUTDATED, type Json } from "@/lib/collab.shared";
import { SECRET_NOT_CONFIGURED, signDirectoryBody } from "@/lib/directory-webhook.server";
import { sokosautiBaseUrl } from "@/lib/sokosauti-sync.server";
import { UserFacingError, isUserFacingError } from "@/lib/userFacingError";

// The relay, a route of the SokoSauti web app (its worker).
export const WORKER_RELAY_PATH = "/api/public/creators/collab-relay";

type RelayAction =
  | "rate_card.get"
  | "rate_card.upsert"
  | "bookings.list"
  | "booking.update_status"
  | "deliverable.check"
  | "deliverable.publish"
  | "deliverable.withdraw";

/** A relay answer that wasn't 2xx: its HTTP status, its `error` code and its body. */
export class RelayError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly body: Record<string, Json> | null;
  readonly retryable: boolean;
  constructor(action: string, status: number, message: string, body: Record<string, Json> | null) {
    super(`Relay ${action} failed: ${message}`);
    this.name = "RelayError";
    this.status = status;
    this.body = body;
    this.code = body && typeof body.error === "string" ? body.error : null;
    this.retryable = status >= 500 || status === 429;
  }
}

/**
 * What a person reads when the relay fails (user-safe-errors C07-C09). A RelayError keeps its
 * technical message ("Relay booking.update_status failed: HTTP 502") for the log and for the
 * server's own checks; only these sentences reach the page.
 */
export const RELAY_WORDS = {
  changed: "This booking has changed. Reload Collabs to see where it stands.",
  refused: "This booking can't be updated from here. Reload Collabs to see where it stands.",
  syncing: "Your profile is still syncing with SokoSauti. Try again in a few minutes.",
  unreachable: "We couldn't reach SokoSauti. Try again in a few minutes.",
  closed: "Collabs isn't available right now. Try again later.",
  bookingUnread: "We couldn't load this booking. Try again.",
} as const;

/** SokoSauti's answers that mean the booking moved on (answered elsewhere, cancelled, funded, gone). */
const BOOKING_CHANGED = new Set([
  "invalid_booking_or_status",
  "booking_funded",
  "booking_status_changed",
  "booking_not_found",
]);

/**
 * A Collabs server function's failure as the page may show it: a RelayError or a network failure
 * becomes RELAY_WORDS (logged first); our own sentences and anything else pass on (the server
 * function boundary replaces anything else with a plain sentence).
 *
 * - The booking moved on: "changed" (code conflict; the page reloads the list).
 * - SokoSauti refused this request for good (any other 4xx but a signature or clock problem):
 *   "refused" (code conflict too, so the list reloads); trying again cannot help.
 * - A retryable answer, a 5xx, our own signature or clock (401) or no answer: "unreachable".
 */
export function relayFailure(e: unknown): unknown {
  if (isUserFacingError(e)) return e;
  if (e instanceof RelayError) {
    console.error("[collab.relay]", e.message, e.status);
    if (e.code && BOOKING_CHANGED.has(e.code)) {
      return new UserFacingError(RELAY_WORDS.changed, "conflict");
    }
    if (e.code === "creator_not_synced")
      return new UserFacingError(RELAY_WORDS.syncing, "unavailable");
    if (!e.retryable && e.status >= 400 && e.status < 500 && e.status !== 401) {
      return new UserFacingError(RELAY_WORDS.refused, "conflict");
    }
    return new UserFacingError(RELAY_WORDS.unreachable, "unavailable");
  }
  if (e instanceof TypeError) {
    console.error("[collab.relay] unreachable", e);
    return new UserFacingError(RELAY_WORDS.unreachable, "unavailable");
  }
  return e;
}

/** Where the relay is called: the SokoSauti web app's relay route. */
export function relayUrl(): string {
  return `${sokosautiBaseUrl()}${WORKER_RELAY_PATH}`;
}

async function callRelayOnce(
  action: RelayAction,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<Json> {
  // Sign the exact byte string that is sent — stringify once, sign that.
  const body = JSON.stringify({ action, external_id: externalId, ...payload });
  const signature = await signDirectoryBody(body);
  if (!signature) {
    // The setting's name goes to the log only; the person reads that Collabs is unavailable.
    console.error(`[config] Directory relay: ${SECRET_NOT_CONFIGURED}`);
    throw new UserFacingError(RELAY_WORDS.closed, "unavailable");
  }

  const init: RequestInit = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-SokoSauti-Signature": signature,
      "X-SokoSauti-Timestamp": String(Date.now()),
    },
    body,
  };
  const response = await fetch(relayUrl(), init);
  const text = await response.text();
  let json: Json = null;
  try {
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  if (!response.ok) {
    const body = json && typeof json === "object" && !Array.isArray(json) ? json : null;
    const message =
      body && "error" in body ? String(body.error) : text || `HTTP ${response.status}`;
    throw new RelayError(action, response.status, message, body);
  }
  return json;
}

async function callRelay(
  action: RelayAction,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<Json> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await callRelayOnce(action, externalId, payload);
    } catch (error) {
      lastError = error;
      const retryable =
        (error as Error & { retryable?: boolean }).retryable === true || error instanceof TypeError; // network failure
      if (!retryable || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
    }
  }
  // A RelayError keeps its code for the callers' own checks; a network failure (fetch's TypeError)
  // or anything stranger is logged and becomes our sentence.
  if (lastError instanceof RelayError || isUserFacingError(lastError)) throw lastError;
  console.error("[collab.relay] unreachable", action, lastError);
  throw new UserFacingError(RELAY_WORDS.unreachable, "unavailable");
}

// Premium while the lifecycle row's plan is Premium: a scheduled move to Free,
// a card renewal in flight and a failed renewal's grace all still count. The
// period settler moves the row to Free when the period really ends.
// Reads the caller's own lifecycle row (owner SELECT under RLS).
async function ensurePremium(supabase: SupabaseClient, userId: string): Promise<void> {
  const { data, error } = await supabase
    .from("premium_subscriptions")
    .select("plan")
    .eq("user_id", userId)
    .eq("environment", "live")
    .maybeSingle();
  if (error) {
    console.error("[collab] premium read failed", error);
    throw new UserFacingError(
      "We couldn't check your Premium plan. Try again in a few minutes.",
      "unavailable",
    );
  }
  const row = data as { plan?: string | null } | null;
  if (row?.plan !== "premium") {
    throw new UserFacingError("Rate cards come with Creator Premium.", "forbidden");
  }
}

// Funding state pushed by the brand app's lifecycle webhook. Fresher than the
// relay snapshot, so it can both unlock and lock deliverable actions.
async function webhookEscrowStatus(bookingId: string): Promise<string | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const code = `SS-${bookingId.slice(0, 8).toUpperCase()}`;
    const { data } = await supabaseAdmin
      .from("collab_escrow_state")
      .select("escrow_status,can_upload_deliverables,booking_id,contract_ref")
      .or(`booking_id.eq.${bookingId},contract_ref.eq.${code}`)
      .limit(1)
      .maybeSingle();
    return data?.escrow_status ?? null;
  } catch {
    return null;
  }
}

/** Whether the creator may deliver for a booking now: funded, in its period, a slot free. */
export type DeliverableCheck =
  | { ok: true; booking: CheckedBooking | null }
  | { ok: false; reason: DeliverableRefusal; message: string };

export type DeliverableRefusal =
  | "unfunded"
  | "refunded"
  | "released"
  | "ended"
  | "type_full"
  | "not_found"
  | "unavailable";

export type { CheckedBooking };

/** The answer for a booking that can't take a deliverable; `status` is the relay's escrow status. */
function refuse(reason: DeliverableRefusal, status?: string): DeliverableCheck {
  const message =
    reason === "refunded"
      ? "This campaign was refunded to the brand. Uploads are closed."
      : reason === "released"
        ? "This campaign is already settled. Uploads are closed."
        : reason === "ended"
          ? "This campaign has ended. Uploads are closed."
          : reason === "type_full"
            ? "This booking already has every post of this kind it booked."
            : reason === "not_found"
              ? "We couldn't find this booking."
              : reason === "unavailable"
                ? "Your account can't deliver for this booking right now."
                : !status || status === "awaiting_funding" || status === "not_funded"
                  ? "Brands must fund this campaign before you can upload."
                  : "Uploads are closed for this campaign.";
  // Any other escrow status is a code: logged, never part of the sentence (user-safe-errors C12).
  if (message === "Uploads are closed for this campaign.") {
    console.warn("[collab] uploads closed, escrow status", status);
  }
  return { ok: false, reason, message };
}

/** deliverable.check's refusals (SokoSauti's creator_deliverable_check, migration 0030). */
const CHECK_REFUSALS: Record<string, DeliverableRefusal> = {
  booking_not_accepted: "unfunded",
  escrow_not_funded: "unfunded",
  escrow_refunded: "refunded",
  escrow_released: "released",
  campaign_ended: "ended",
  content_type_not_in_booking: "type_full",
  content_type_quota_reached: "type_full",
  campaign_id_not_found: "not_found",
  creator_unavailable: "unavailable",
};

function str(v: Json | undefined): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** deliverable.check's answer: the brand, the campaign's end and the format's free slots. */
function checkedBooking(
  answer: Json,
  bookingId: string,
  contentType: DeliverableType | null,
): CheckedBooking {
  const a = answer && typeof answer === "object" && !Array.isArray(answer) ? answer : {};
  const brand = a.brand && typeof a.brand === "object" && !Array.isArray(a.brand) ? a.brand : {};
  const types = a.types && typeof a.types === "object" && !Array.isArray(a.types) ? a.types : {};
  const type = contentType ? types[contentType] : null;
  let slotsLeft = 0;
  if (type && typeof type === "object" && !Array.isArray(type)) {
    const booked = Number(type.booked ?? 0);
    const active = Number(type.active ?? 0);
    const sentBack = Array.isArray(type.sent_back) ? type.sent_back.length : 0;
    slotsLeft = Math.max(
      0,
      (Number.isFinite(booked) ? booked : 0) - (Number.isFinite(active) ? active : 0) + sentBack,
    );
  }
  const id = str(a.booking_id)?.toLowerCase() ?? bookingId.toLowerCase();
  return {
    bookingId: id,
    campaignCode: str(a.campaign_code)?.toUpperCase() ?? `SS-${id.slice(0, 8).toUpperCase()}`,
    endsAt: str(a.ends_at),
    brand: {
      user_id: str(brand.user_id),
      username: str(brand.username)?.toLowerCase() ?? null,
      business_name: str(brand.business_name),
      logo_url: str(brand.logo_url),
    },
    slotsLeft,
  };
}

/**
 * The check against a SokoSauti that doesn't know deliverable.check yet (before its phase 1a): the
 * booking list. Nothing passes without an answer that says funded.
 */
async function legacyCheck(userId: string, bookingId: string): Promise<DeliverableCheck> {
  const result = await callRelay("bookings.list", userId, {});
  const bookings =
    result && typeof result === "object" && !Array.isArray(result) ? result.bookings : null;
  if (!Array.isArray(bookings)) {
    console.error("[collab] bookings.list answered without bookings");
    throw new UserFacingError(RELAY_WORDS.bookingUnread, "unavailable");
  }
  const row = bookings.find(
    (booking) =>
      booking && typeof booking === "object" && !Array.isArray(booking) && booking.id === bookingId,
  );
  if (!row || typeof row !== "object" || Array.isArray(row)) return refuse("not_found");
  const escrow = row.escrow;
  const nested = escrow && typeof escrow === "object" && !Array.isArray(escrow) ? escrow : null;
  // The relay returns flat escrow_* fields; `row.status` is the booking status.
  const canUpload =
    nested?.can_upload_deliverables === true || row.can_upload_deliverables === true;
  const fundedFlag = nested?.escrow_funded === true || row.escrow_funded === true;
  if (canUpload || fundedFlag) return { ok: true, booking: null };
  const rawStatus = nested?.status ?? nested?.escrow_status ?? row.escrow_status;
  const status = typeof rawStatus === "string" ? rawStatus : undefined;
  return status === "refunded" || status === "released"
    ? refuse(status)
    : refuse("unfunded", status);
}

/**
 * Whether the creator may deliver for a booking now, from SokoSauti's relay (deliverable.check: the
 * same rules its publish enforces, read from the escrow), with the brand and the format's free slots
 * when `contentType` is given. A refund or settlement pushed here closes it at once, but pushed state
 * never opens anything. A definite no is an answer; a relay or network failure throws, so the caller
 * can retry. The create flow asks before it uploads anything for a brand and again before it
 * delivers (checkDeliverable in collab.functions.ts); createPost's booked path and the first
 * delivery of a post with no booked row ask for the brand.
 */
export async function checkDeliverableForUser(
  userId: string,
  bookingId: string,
  contentType: DeliverableType | null = null,
): Promise<DeliverableCheck> {
  const pushed = await webhookEscrowStatus(bookingId);
  if (pushed === "refunded" || pushed === "released") return refuse(pushed);
  let answer: Json;
  try {
    answer = await callRelay("deliverable.check", userId, {
      booking_id: bookingId,
      ...(contentType ? { content_type: contentType } : {}),
    });
  } catch (e) {
    if (e instanceof RelayError && !e.retryable) {
      if (e.code === "unknown_action") return await legacyCheck(userId, bookingId);
      const reason = e.code ? CHECK_REFUSALS[e.code] : undefined;
      if (reason) {
        const status =
          e.body && typeof e.body.escrow_status === "string" ? e.body.escrow_status : undefined;
        return refuse(reason, status);
      }
    }
    throw e;
  }
  return { ok: true, booking: checkedBooking(answer, bookingId, contentType) };
}

/**
 * The booking a booked post binds to, or a BookingRefusal (spec 5.8 codes). Null when SokoSauti
 * answered from its booking list (no brand to bind): the post is then made the plain way.
 */
export async function bookingForPost(
  userId: string,
  bookingId: string,
  contentType: DeliverableType,
): Promise<CheckedBooking | null> {
  let check: DeliverableCheck;
  try {
    check = await checkDeliverableForUser(userId, bookingId, contentType);
  } catch (e) {
    console.warn("[collab] booking check unreachable", e instanceof Error ? e.message : e);
    throw new BookingRefusal("check_unreachable");
  }
  if (!check.ok) {
    const code =
      check.reason === "unfunded"
        ? "unfunded"
        : check.reason === "type_full"
          ? "type_full"
          : "booking_closed";
    throw new BookingRefusal(code, code === "booking_closed" ? check.message : undefined);
  }
  return check.booking;
}

/**
 * relay deliverable.withdraw (never refused by SokoSauti): the post was deleted by its creator or
 * removed by a moderator. Unknown to SokoSauti (never delivered, or the creator isn't listed) is
 * not_found, which counts as done.
 */
export const withdrawDeliverableFor: Withdraw = async (creatorId, postId, reason, childSafety) => {
  try {
    const answer = await callRelay("deliverable.withdraw", creatorId, {
      post_id: postId,
      reason,
      ...(childSafety ? { child_safety: true } : {}),
    });
    const a = answer && typeof answer === "object" && !Array.isArray(answer) ? answer : {};
    return { status: "ok", deliverableStatus: reviewStatusOf(a.deliverable_status) };
  } catch (e) {
    if (
      e instanceof RelayError &&
      e.status === 404 &&
      (e.code === "deliverable_not_found" || e.code === "creator_not_synced")
    ) {
      return { status: "not_found" };
    }
    throw e;
  }
};

async function assertFunded(userId: string, bookingId: string): Promise<void> {
  const check = await checkDeliverableForUser(userId, bookingId);
  if (!check.ok) throw new UserFacingError(check.message, "refused");
}

export async function getRateCardForUser(userId: string): Promise<Json> {
  return await callRelay("rate_card.get", userId, {});
}

export async function saveRateCardForUser(
  supabase: SupabaseClient,
  userId: string,
  data: Record<string, unknown>,
): Promise<Json> {
  await ensurePremium(supabase, userId);
  // Payout accounts are managed separately through SokoSauti (Paystack Transfers).
  return await callRelay("rate_card.upsert", userId, { ...data, currency: "USD" });
}

export async function listBookingsForUser(userId: string): Promise<Json> {
  const result = await callRelay("bookings.list", userId, {});
  // Heals the booked posts' states from SokoSauti's answer (lost pushes and answers); never fails
  // the list.
  const bookings =
    result && typeof result === "object" && !Array.isArray(result) ? result.bookings : null;
  if (Array.isArray(bookings)) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { reconcileBookedPosts } = await import("@/lib/booked-posts.server");
      await reconcileBookedPosts(supabaseAdmin as unknown as SupabaseClient, userId, bookings);
    } catch (e) {
      console.error("[collab] booked posts not reconciled", e instanceof Error ? e.message : e);
    }
    await addBrandHandles(bookings);
  }
  return result;
}

/**
 * Each booking's `brand.profile_handle`: the handle of the brand's SokoSauti Creators profile, when
 * it has one (brandHandles, the lookup the "Paid partnership" label uses). The Accept sheet names
 * the pair as fans will see it on the posts (licence v2). Best effort: a failure sets none, and the
 * sheet then names the brand by its business name.
 */
async function addBrandHandles(bookings: Json[]): Promise<void> {
  try {
    const ids = bookings
      .map((b) => (b && typeof b === "object" && !Array.isArray(b) ? b.brand_user_id : null))
      .filter((id): id is string => typeof id === "string" && !!id);
    if (!ids.length) return;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { brandHandles } = await import("@/lib/booked-posts.server");
    const handles = await brandHandles(supabaseAdmin as unknown as SupabaseClient, ids);
    for (const b of bookings) {
      if (!b || typeof b !== "object" || Array.isArray(b)) continue;
      const brand = b.brand;
      const handle = typeof b.brand_user_id === "string" ? handles.get(b.brand_user_id) : undefined;
      if (handle && brand && typeof brand === "object" && !Array.isArray(brand)) {
        brand.profile_handle = handle;
      }
    }
  } catch (e) {
    console.warn("[collab] brand handles not added", e instanceof Error ? e.message : e);
  }
}

/** The Accept sheet's terms are not the booking's any more (SokoSauti answered 409 licence_changed). */
export const LICENCE_CHANGED = "The terms of this booking changed. Check them again, then accept.";

export async function updateBookingForUser(
  userId: string,
  data: Record<string, unknown>,
): Promise<Json> {
  // "Accept and agree" names the version whose bullets the sheet showed (ad_sheet; none from a build
  // older than licence v2, which only knew v1's). Agreeing to a licence from another version's
  // bullets is refused before SokoSauti hears of it.
  const { ad_sheet: sheet, ...body } = data;
  if (body.ad_terms !== undefined && (sheet ?? "v1") !== body.ad_terms) {
    throw new UserFacingError(SHEET_CHANGED, "refused");
  }
  try {
    return await callRelay("booking.update_status", userId, body);
  } catch (e) {
    // Nothing was accepted: the sheet shows the booking's current terms after a reload.
    if (e instanceof RelayError && e.code === "licence_changed")
      throw new UserFacingError(LICENCE_CHANGED, "conflict");
    if (e instanceof RelayError && e.code === "licence_required")
      throw new UserFacingError(LICENCE_REQUIRED, "refused");
    // The booking's version is no longer the newest in force: the brand has to send it again.
    if (e instanceof RelayError && e.code === "licence_outdated")
      throw new UserFacingError(TERMS_OUTDATED(), "refused");
    throw e;
  }
}

/** The refusals for a delivery that names a post the caller can't deliver. */
export const NOT_YOUR_POST = "This post isn't yours to deliver.";
export const NOT_A_BRAND_POST = "This post wasn't made for a brand.";

/** What the relay's publish allows for a title and a caption (PublishSchema). */
const MAX_TITLE = 140;
const MAX_CAPTION = 2200;

/** The columns of the creator's post that a delivery is built from. */
type DeliveredPost = {
  creator_id: string;
  type: string;
  cover_url: string | null;
  media_url: string | null;
  trailer_url: string | null;
  slides: string[] | null;
  title: string | null;
  caption: string | null;
  collab_brand: string | null;
};

/** The creator's post a delivery names, or NOT_YOUR_POST. */
async function readDeliveredPost(userId: string, postId: string): Promise<DeliveredPost> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: row, error } = await supabaseAdmin
    .from("posts")
    .select("creator_id,type,cover_url,media_url,trailer_url,slides,title,caption,collab_brand")
    .eq("id", postId)
    .maybeSingle();
  if (error) {
    console.error("[collab] delivered post read failed", error);
    throw new UserFacingError(RELAY_WORDS.bookingUnread, "unavailable");
  }
  const post = row as DeliveredPost | null;
  if (!post || post.creator_id !== userId) throw new UserFacingError(NOT_YOUR_POST, "forbidden");
  return post;
}

/**
 * The relay body for a delivery that names its post (the relay's v2: one deliverable per post, the
 * handle shown to the brand). The relay trusts it to come from this app's database, so it never
 * takes the browser's word: the post must be the caller's own brand post (a booked post, or one
 * made for a brand by a build before booked posts), the media and thumbnail are its stored files
 * (the video for a Reel or Video, else the first photo; the cover as the thumbnail), the title and
 * caption are the post's, and the handle is the creator's profile's.
 */
async function deliveryFromPost(
  userId: string,
  postId: string,
  data: Record<string, unknown> & { booking_id: string },
  booked: boolean,
): Promise<Record<string, unknown>> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const post = await readDeliveredPost(userId, postId);
  if (!booked && !post.collab_brand?.trim()) throw new UserFacingError(NOT_A_BRAND_POST, "refused");

  const video = post.type === "Reel" || post.type === "Video";
  const cover = post.cover_url || post.slides?.[0] || null;
  const primary = video ? post.media_url || post.trailer_url || cover : cover;
  const { signMaybe } = await import("@/lib/sign-media.server");
  const mediaUrl = await signMaybe(primary);
  if (!mediaUrl) throw new UserFacingError("This post has no media to deliver.", "refused");
  const thumbnailUrl = (await signMaybe(cover)) ?? mediaUrl;

  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("handle")
    .eq("id", userId)
    .maybeSingle();
  const handle = (profile as { handle?: string | null } | null)?.handle?.trim();
  const caption = post.caption?.trim();
  return {
    booking_id: data.booking_id,
    post_id: postId,
    content_type: data.content_type,
    media_url: mediaUrl,
    thumbnail_url: thumbnailUrl,
    title: (post.title ?? "").slice(0, MAX_TITLE),
    ...(caption ? { caption: caption.slice(0, MAX_CAPTION) } : {}),
    ...(handle ? { creator_handle: handle } : {}),
  };
}

/** Why a delivery that names its post can't go: refused before anything is sent. */
export const POST_FOR_ANOTHER_BOOKING = "This post was made for another booking.";
export const POST_DELETED = "This post was deleted, so it can't be delivered.";

/**
 * The post's booked row before it is delivered (the create flow's publishDeliverable path). A post
 * made by createPost's booked path has one; a post made without it (a build before booked posts,
 * or before migration 0021 was applied) is bound now, after SokoSauti confirms the booking, so it
 * carries the label from its first delivery. Null when post_bookings isn't there: the delivery goes
 * as before.
 */
async function bookedRowForDelivery(
  userId: string,
  postId: string,
  bookingId: string,
  contentType: DeliverableType,
): Promise<PostBookingRow | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as SupabaseClient;
  const { readBookedRows, bindBookedPost } = await import("@/lib/booked-posts.server");
  const rows = await readBookedRows(admin, [postId]);
  if (!rows) return null;
  let row = rows.get(postId) ?? null;
  if (!row) {
    const post = await readDeliveredPost(userId, postId);
    if (!post.collab_brand?.trim()) throw new UserFacingError(NOT_A_BRAND_POST, "refused");
    const booking = await bookingForPost(userId, bookingId, contentType);
    if (!booking) return null;
    const bound = await bindBookedPost(admin, {
      postId,
      creatorId: userId,
      contentType,
      booking,
      countSlots: true,
    });
    if (!bound) return null;
    row = (await readBookedRows(admin, [postId]))?.get(postId) ?? null;
    if (!row) return null;
  }
  if (row.creator_id !== userId) throw new UserFacingError(NOT_YOUR_POST, "forbidden");
  if (row.booking_id !== bookingId.toLowerCase())
    throw new UserFacingError(POST_FOR_ANOTHER_BOOKING, "refused");
  if (row.removed_at) throw new UserFacingError(POST_DELETED, "refused");
  if (row.booking_state !== "open") throw new BookingRefusal("booking_closed");
  return row;
}

export async function publishDeliverableForUser(
  userId: string,
  data: Record<string, unknown> & { booking_id: string; content_type: DeliverableType },
): Promise<Json> {
  // The browser's handles never reach the relay (it shows creator_handle to the brand); a delivery
  // that names its post is built from the database instead (deliveryFromPost).
  const { post_id: postId, creator_handle: _creator, brand_handle: _brand, ...rest } = data;
  if (typeof postId !== "string" || !postId) {
    await assertFunded(userId, data.booking_id);
    return await callRelay("deliverable.publish", userId, rest);
  }

  const row = await bookedRowForDelivery(userId, postId, data.booking_id, data.content_type);
  if (row && row.delivery_status === "delivered" && row.deliverable_id) {
    return { ok: true, duplicate: true, deliverable: { id: row.deliverable_id } };
  }
  // A booked row was checked and bound above; without one this checks funding as before.
  if (!row) await assertFunded(userId, data.booking_id);
  const body = await deliveryFromPost(
    userId,
    postId,
    { ...rest, booking_id: data.booking_id },
    !!row,
  );
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as SupabaseClient;
  const { recordDelivered, recordUnsent } = await import("@/lib/booked-posts.server");
  try {
    const answer = await callRelay("deliverable.publish", userId, body);
    if (row) await recordDelivered(admin, row, answer);
    return answer;
  } catch (e) {
    if (row) await recordUnsent(admin, row, e);
    throw e;
  }
}
