// Creating a post: the handler behind createPost (src/lib/posts.functions.ts). Server-only.
//
// The phone makes the post's id (crypto.randomUUID()) when the composer opens and sends it with
// every retry, so a lost response on a weak network never makes a second post. The retry's insert
// fails with a unique violation (23505) on that id; when the existing row is the same creator's,
// the call answers { id, duplicate: true } and sends no mention notifications again. An id that
// belongs to another creator's post is an error.
//
// The insert names its columns one by one, so an input that is not a column (or a column this
// build does not write yet, like location before migration 0020 is applied) never reaches it.
//
// A post for a brand booking (booking_id and content_type) is a booked post (AD-SPEC phase 1b):
// SokoSauti's relay confirms the booking first (deliverable.check: funded, in its period, a slot of
// that format free) and names the brand; then create_booked_post (migration 0021) writes the post and
// its post_bookings row in one transaction, with the service role, so it shows "@brand × @creator ·
// Paid partnership" from the start. The client's collab_brand is never used for it. A refusal posts
// nothing (unfunded, booking_closed, type_full, check_unreachable, bad_file: the create flow's
// codes). Before 0021 is applied the post is made the plain way, with SokoSauti's brand name.

import type { SupabaseClient } from "@supabase/supabase-js";

import { LOCATION_ENABLED } from "@/components/create/flags";
import type { CheckedBooking, DeliverableType } from "@/lib/booked-posts.server";
import { containsLink, sanitizeText } from "@/lib/moderation";
import type { CreatePostInput } from "@/lib/posts.functions";
import { MAX_LOCATION_LENGTH } from "@/lib/posts.shared";

/** What createPost answers. `duplicate` is set when the id had already been posted. */
export interface CreatedPost {
  id: string;
  duplicate?: boolean;
  /** A booked post: its campaign and the brand SokoSauti named. */
  booked?: { campaignCode: string; brandName: string | null; brandUsername: string | null };
}

/** The booked formats a post type can be (Reel → reel, Video → video, Photo → photo or post). */
const FITS: Record<string, readonly DeliverableType[]> = {
  Reel: ["reel"],
  Video: ["video"],
  Photo: ["photo", "post"],
};

/** The refusal for a post whose type isn't the booked format. */
export const WRONG_TYPE_FOR_BOOKING = "This post isn't the kind of post the booking asked for.";

/**
 * The refusal for a link in any text field. The phone maps "Links aren't allowed" to
 * `moderation`.
 */
export const LINKS_NOT_ALLOWED =
  "Links aren't allowed in captions. Please remove URLs and try again.";

/** posts.location's CHECK (migration 0020) and CreateSchema's limit (src/lib/posts.shared.ts). */
export { MAX_LOCATION_LENGTH };

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = "23505";

export interface CreatePostDeps {
  /** The service role: mention notifications and the booked path. Loaded when needed. */
  admin?: SupabaseClient;
  /** SokoSauti's booking check for the booked path (bookingForPost in collab.server.ts). */
  bookingFor?: (
    userId: string,
    bookingId: string,
    contentType: DeliverableType,
  ) => Promise<CheckedBooking | null>;
}

async function adminOf(deps: CreatePostDeps): Promise<SupabaseClient> {
  return (
    deps.admin ??
    ((await import("@/integrations/supabase/client.server"))
      .supabaseAdmin as unknown as SupabaseClient)
  );
}

/**
 * Inserts the creator's post with their own client (RLS and the suspension triggers apply), or for
 * a booking through create_booked_post, then notifies the creators it mentions. `data` is
 * createPost's parsed input.
 */
export async function createPostForUser(
  supabase: SupabaseClient,
  userId: string,
  data: CreatePostInput,
  deps: CreatePostDeps = {},
): Promise<CreatedPost> {
  const location = data.location ?? null;
  // Spam gate: no links in the title, caption, brand or location. This IS surfaced.
  if (
    containsLink(data.title) ||
    containsLink(data.caption) ||
    containsLink(data.collab_brand) ||
    containsLink(location)
  ) {
    throw new Error(LINKS_NOT_ALLOWED);
  }
  // Silent sanitization for sexual and adult terms: the post still ships, with the offending
  // words scrubbed to ***.
  const row = {
    ...(data.id ? { id: data.id } : {}),
    type: data.type,
    title: sanitizeText(data.title),
    caption: sanitizeText(data.caption),
    category: data.category,
    industry: data.industry,
    is_hd: data.is_hd,
    cover_url: data.cover_url,
    media_url: data.media_url,
    trailer_url: data.trailer_url,
    slides: data.slides,
    collab_brand: sanitizeText(data.collab_brand),
    video_normalized: data.type !== "Video" && data.type !== "Reel" ? true : data.video_normalized,
    creator_id: userId,
    // A scrubbed word can come out longer than it went in, so the CHECK's limit is kept here too.
    ...(LOCATION_ENABLED
      ? { location: location ? sanitizeText(location).slice(0, MAX_LOCATION_LENGTH) : null }
      : {}),
  };

  let created: CreatedPost;
  if (data.booking_id && data.content_type) {
    created = await createBooked(supabase, userId, data, row, deps);
  } else {
    created = await insertPlain(supabase, userId, data.id, row);
  }
  if (!created.duplicate) await notifyMentions(supabase, userId, created.id, data, deps);
  return created;
}

/** The plain insert, with the creator's own client. A retry of the same id is a duplicate. */
async function insertPlain(
  supabase: SupabaseClient,
  userId: string,
  id: string | undefined,
  row: Record<string, unknown>,
): Promise<CreatedPost> {
  const { data: inserted, error } = await supabase.from("posts").insert(row).select("id").single();
  if (error) {
    if (error.code === UNIQUE_VIOLATION && id) {
      const { data: existing } = await supabase
        .from("posts")
        .select("id,creator_id")
        .eq("id", id)
        .maybeSingle();
      if ((existing as { creator_id?: string } | null)?.creator_id === userId) {
        return { id, duplicate: true };
      }
    }
    throw error;
  }
  return { id: (inserted as { id: string }).id };
}

/** The booked path (see the top of this file). */
async function createBooked(
  supabase: SupabaseClient,
  userId: string,
  data: CreatePostInput,
  row: Record<string, unknown>,
  deps: CreatePostDeps,
): Promise<CreatedPost> {
  const contentType = data.content_type as DeliverableType;
  const { BookingRefusal } = await import("@/lib/booked-posts.server");
  if (!FITS[data.type]?.includes(contentType)) throw new Error(WRONG_TYPE_FOR_BOOKING);
  // Every file in the creator's own folder: the brand receives these, and they are frozen.
  const files = [data.cover_url, data.media_url, data.trailer_url, ...(data.slides ?? [])].filter(
    (f): f is string => !!f,
  );
  if (files.some((f) => !f.startsWith(`${userId}/`))) throw new BookingRefusal("bad_file");

  const bookingFor = deps.bookingFor ?? (await import("@/lib/collab.server")).bookingForPost;
  const booking = await bookingFor(userId, data.booking_id!, contentType);
  // A SokoSauti that answered from its booking list named no brand: posted as before.
  if (!booking) return await insertPlain(supabase, userId, data.id, row);

  const id = data.id ?? crypto.randomUUID();
  const { createBookedPost } = await import("@/lib/booked-posts.server");
  const made = await createBookedPost(
    await adminOf(deps),
    { ...row, id, creator_id: userId },
    booking,
    contentType,
  );
  const booked = {
    campaignCode: booking.campaignCode,
    brandName: booking.brand.business_name,
    brandUsername: booking.brand.username,
  };
  if (made) return { id: made.id, duplicate: made.duplicate || undefined, booked };
  // Migration 0021 isn't applied: the plain post, with SokoSauti's name for the brand rather than
  // the creator's text.
  const brandName =
    booking.brand.business_name ?? (booking.brand.username ? `@${booking.brand.username}` : null);
  return await insertPlain(supabase, userId, id, {
    ...row,
    id,
    collab_brand: brandName ?? row.collab_brand,
  });
}

/** Notifies the creators a post's caption or title mentions (@handle). Never fails the post. */
async function notifyMentions(
  supabase: SupabaseClient,
  userId: string,
  id: string,
  data: CreatePostInput,
  deps: CreatePostDeps,
): Promise<void> {
  try {
    const text = `${data.caption ?? ""}\n${data.title ?? ""}`;
    const handles = Array.from(
      new Set(Array.from(text.matchAll(/@([A-Za-z0-9_.]{2,32})/g)).map((m) => m[1]!.toLowerCase())),
    );
    if (handles.length > 0) {
      const { data: mentioned } = await supabase
        .from("profiles")
        .select("id,handle")
        .in("handle", handles);
      const targets = ((mentioned ?? []) as Array<{ id: string }>).filter((p) => p.id !== userId);
      if (targets.length > 0) {
        const preview = (data.caption || data.title || "").slice(0, 140);
        const admin = await adminOf(deps);
        await admin.from("notifications").insert(
          targets.map((p) => ({
            user_id: p.id,
            actor_id: userId,
            type: "mention",
            post_id: id,
            body: preview,
          })),
        );
      }
    }
  } catch (e) {
    console.error("mention notify failed", e);
  }
}
