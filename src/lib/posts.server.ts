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
//
// While MEDIA_SHAPE_ENABLED (migration 0025) the row also names media_width, media_height and
// duration_ms: the posted file's size and length, checked against the post's type first (a non-GIF
// photo is within the sanity bound 1:20 to 20:1, PHOTO_RATIO_MIN..MAX; SHAPE_DOES_NOT_FIT
// otherwise; no length is refused, since no kind has a length limit). Older clients send none and
// aren't checked. create_booked_post doesn't copy them, so a booked post gets
// them in a second update with the service role.
//
// updateCaptionForUser is Edit caption (create-v3 3.7): the owner's own session writes the scrubbed
// caption and the title made from it, so RLS, and 0021's booked_post_locked for a paid partnership
// whose booking is open or paid, still decide; only creators newly mentioned are told.

import type { SupabaseClient } from "@supabase/supabase-js";

import { LOCATION_ENABLED, MEDIA_SHAPE_ENABLED } from "@/components/create/flags";
import type {
  CheckedBooking,
  DeleteOutcome,
  DeliverableType,
  Withdraw,
} from "@/lib/booked-posts.server";
import { containsLink, sanitizeText } from "@/lib/moderation";
import type { CreatePostInput } from "@/lib/posts.functions";
import {
  MAX_LOCATION_LENGTH,
  MAX_TITLE_LENGTH,
  PHOTO_RATIO_MAX,
  PHOTO_RATIO_MIN,
  SHAPE_DOES_NOT_FIT,
} from "@/lib/posts.shared";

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
export { MAX_LOCATION_LENGTH, SHAPE_DOES_NOT_FIT };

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
  if (MEDIA_SHAPE_ENABLED && !shapeFits(data)) throw new Error(SHAPE_DOES_NOT_FIT);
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
    ...(MEDIA_SHAPE_ENABLED ? shapeColumns(data) : {}),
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

/** The 0025 columns createPost writes: the posted file's size, and a Reel's or Video's length. */
export type ShapeColumns = {
  media_width: number | null;
  media_height: number | null;
  duration_ms: number | null;
};

/** The 0025 columns for a post: a size only as a pair, a length only for a Reel or a Video. */
export function shapeColumns(
  data: Pick<CreatePostInput, "type" | "media_width" | "media_height" | "duration_ms">,
): ShapeColumns {
  const paired = data.media_width != null && data.media_height != null;
  const motion = data.type === "Reel" || data.type === "Video";
  return {
    media_width: paired ? data.media_width! : null,
    media_height: paired ? data.media_height! : null,
    duration_ms: motion && data.duration_ms != null ? data.duration_ms : null,
  };
}

/** A cover file that is a GIF (posted as it is, in its own shape). */
const GIF_PATH = /\.gif(\?|$)/i;

/**
 * Whether a post's stated shape fits its type (create-v3 7): a photo or carousel that isn't a GIF
 * is within 1:20 to 20:1 (PHOTO_RATIO_MIN..MAX, a sanity bound: photos post at their own shape
 * since 1 Nov 2026). Any length fits a video or a reel (no kind has a length limit; 0025's CHECK
 * keeps 0 to 6 h). Nothing stated, nothing checked (older clients).
 */
export function shapeFits(
  data: Pick<
    CreatePostInput,
    "type" | "cover_url" | "media_width" | "media_height" | "duration_ms"
  >,
): boolean {
  if (
    data.type === "Photo" &&
    data.media_width != null &&
    data.media_height != null &&
    !GIF_PATH.test(data.cover_url)
  ) {
    const r = data.media_width / data.media_height;
    if (r < PHOTO_RATIO_MIN || r > PHOTO_RATIO_MAX) return false;
  }
  return true;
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
  if (made) {
    if (!made.duplicate && MEDIA_SHAPE_ENABLED) {
      await setBookedShape(await adminOf(deps), userId, made.id, shapeColumns(data));
    }
    return { id: made.id, duplicate: made.duplicate || undefined, booked };
  }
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

/**
 * A booked post's 0025 columns, set with the service role after create_booked_post (which names
 * its columns and doesn't copy these). 0021's guard lets the service role through, and the columns
 * describe the files rather than change them. A failure never fails the post: viewers measure it.
 */
async function setBookedShape(
  admin: SupabaseClient,
  userId: string,
  postId: string,
  shape: ShapeColumns,
): Promise<void> {
  if (shape.media_width == null && shape.duration_ms == null) return;
  try {
    const { error } = await admin
      .from("posts")
      .update(shape)
      .eq("id", postId)
      .eq("creator_id", userId);
    if (error) throw error;
  } catch (e) {
    console.warn("[posts] booked post's shape not stored", postId, errorMessage(e));
  }
}

/** The @handles a text mentions, lowercased, once each. */
export function mentionedHandles(text: string): string[] {
  return Array.from(
    new Set(Array.from(text.matchAll(/@([A-Za-z0-9_.]{2,32})/g)).map((m) => m[1]!.toLowerCase())),
  );
}

/** Notifies the creators a post's caption or title mentions (@handle). Never fails the post. */
async function notifyMentions(
  supabase: SupabaseClient,
  userId: string,
  id: string,
  data: CreatePostInput,
  deps: CreatePostDeps,
): Promise<void> {
  const handles = mentionedHandles(`${data.caption ?? ""}\n${data.title ?? ""}`);
  const preview = (data.caption || data.title || "").slice(0, 140);
  await notifyHandles(supabase, userId, id, handles, preview, deps);
}

/**
 * Sends a "mention" notification to each creator in `handles` but the author. Never throws.
 * `onceFor`: a caption edit, so a creator this author already told about this post is not told
 * again (removing an @handle and adding it back never re-notifies); if that can't be checked,
 * nobody is told.
 */
async function notifyHandles(
  supabase: SupabaseClient,
  userId: string,
  id: string,
  handles: string[],
  preview: string,
  deps: CreatePostDeps,
  onceFor = false,
): Promise<void> {
  try {
    if (handles.length > 0) {
      const { data: mentioned } = await supabase
        .from("profiles")
        .select("id,handle")
        .in("handle", handles);
      let targets = ((mentioned ?? []) as Array<{ id: string }>).filter((p) => p.id !== userId);
      const admin = targets.length > 0 ? await adminOf(deps) : null;
      if (admin && onceFor) {
        const { data: told, error } = await admin
          .from("notifications")
          .select("user_id")
          .eq("post_id", id)
          .eq("actor_id", userId)
          .eq("type", "mention")
          .in(
            "user_id",
            targets.map((p) => p.id),
          );
        if (error) throw error;
        const already = new Set(((told ?? []) as Array<{ user_id: string }>).map((r) => r.user_id));
        targets = targets.filter((p) => !already.has(p.id));
      }
      if (admin && targets.length > 0) {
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

// ---------------------------------------------------------------- editing a caption

/** What updatePostCaption answers: the caption and title as stored, and when it was edited. */
export interface CaptionEdited {
  ok: true;
  caption: string;
  title: string;
  /** Set only while MEDIA_SHAPE_ENABLED (migration 0025); null otherwise. */
  caption_edited_at: string | null;
}

export interface CaptionEditDeps extends CreatePostDeps {
  /** The suspended ids among `ids`; throws when it can't tell (reports.server suspendedIdsStrict). */
  suspended?: (admin: SupabaseClient, ids: string[]) => Promise<Set<string>>;
  now?: () => Date;
}

/**
 * Edit caption (create-v3 3.7). Refuses a link (LINKS_NOT_ALLOWED), someone else's post
 * (not_authorized), a post that is gone (gone) and a suspended account (account_suspended: 0018's
 * trigger guards only inserts). The caption is scrubbed like createPost's; the hidden title is
 * made again from it when it was made from the old one (deriveTitle), and a title typed by hand in
 * the old create sheet is kept. The update goes through the creator's own session, so RLS and
 * 0021's booked_post_locked (a paid partnership while its booking is open or paid) still decide.
 * caption_edited_at is stamped while MEDIA_SHAPE_ENABLED. Only creators the old caption didn't
 * mention, and who were never told about this post, are told: an @handle removed and added back
 * never notifies twice. An unchanged caption writes nothing.
 */
export async function updateCaptionForUser(
  supabase: SupabaseClient,
  userId: string,
  input: { post_id: string; caption: string },
  deps: CaptionEditDeps = {},
): Promise<CaptionEdited> {
  if (containsLink(input.caption)) throw new Error(LINKS_NOT_ALLOWED);
  const admin = await adminOf(deps);
  const { data: post, error: readError } = await admin
    .from("posts")
    .select("id,creator_id,type,caption,title")
    .eq("id", input.post_id)
    .maybeSingle();
  if (readError) throw readError;
  const old = post as {
    id: string;
    creator_id: string;
    type: string;
    caption: string | null;
    title: string;
  } | null;
  if (!old) throw new Error("gone");
  if (old.creator_id !== userId) throw new Error("not_authorized");
  const suspended = deps.suspended ?? (await import("@/lib/reports.server")).suspendedIdsStrict;
  if ((await suspended(admin, [userId])).has(userId)) throw new Error("account_suspended");

  const oldCaption = old.caption ?? "";
  const oldTitle = old.title;
  const caption = sanitizeText(input.caption);
  if (caption === oldCaption) {
    return { ok: true, caption, title: oldTitle, caption_edited_at: null };
  }
  const { deriveTitle, titleFollowsCaption, titleKind } = await import("@/lib/create/postFields");
  const kind = titleKind(old.type);
  let title = oldTitle;
  if (titleFollowsCaption(oldTitle, oldCaption, kind, sanitizeText)) {
    const { data: profile } = await admin
      .from("profiles")
      .select("display_name")
      .eq("id", userId)
      .maybeSingle();
    const name = (profile as { display_name?: string | null } | null)?.display_name ?? null;
    title = sanitizeText(deriveTitle(caption, kind, name)).slice(0, MAX_TITLE_LENGTH);
  }
  const editedAt = MEDIA_SHAPE_ENABLED ? (deps.now?.() ?? new Date()).toISOString() : null;
  const { data: updated, error } = await supabase
    .from("posts")
    .update({ caption, title, ...(editedAt ? { caption_edited_at: editedAt } : {}) })
    .eq("id", input.post_id)
    .eq("creator_id", userId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!updated) throw new Error("gone");

  // Only creators the old words didn't mention, and never one already told about this post.
  const before = new Set(mentionedHandles(`${oldCaption}\n${oldTitle}`));
  const fresh = mentionedHandles(caption).filter((h) => !before.has(h));
  await notifyHandles(supabase, userId, input.post_id, fresh, caption.slice(0, 140), deps, true);
  return { ok: true, caption, title, caption_edited_at: editedAt };
}

// ---------------------------------------------------------------- deleting a post

/**
 * Owner decision OD-2 (create-v3 3.6), on from launch: when a creator deletes a post that isn't a
 * paid partnership, its photo and video files are queued for the storage cleanup worker, so old
 * links stop working. Off: the files stay, as before. Kill switch, kept.
 */
export const DELETE_POST_FILES: boolean = true;

/** What a post points at, read before it is deleted (afterwards the row is gone). */
export type PostFiles = {
  creator_id: string;
  cover_url: string | null;
  media_url: string | null;
  trailer_url: string | null;
  slides: string[] | null;
  collab_brand: string | null;
};

/**
 * The creator-media paths of a deleted post its creator's delete may clean up: those in the
 * creator's own folder, and a normalised trailer the post pointed at (it may sit in the folder of
 * the helper who made it; reports.server.ts takedownAllowed's rule). Never an avatar, another
 * folder's plain file or an outside URL. Deduplicated.
 */
export function deletedPostPaths(
  userId: string,
  files: Pick<PostFiles, "cover_url" | "media_url" | "trailer_url" | "slides">,
  storagePath: (value: unknown) => string | null,
  normTrailer: RegExp,
): string[] {
  const values = [files.cover_url, files.media_url, files.trailer_url, ...(files.slides ?? [])];
  const out = new Set<string>();
  for (const v of values) {
    const path = storagePath(v);
    if (!path || path.includes("..")) continue;
    if (path.startsWith(`${userId}/`) || normTrailer.test(path)) out.add(path);
  }
  return [...out];
}

/**
 * A Postgres array literal with every element double-quoted, for an `ov` filter: supabase-js joins
 * an array with bare commas, which a path with a comma or a brace would split.
 */
export function pgArray(values: string[]): string {
  return `{${values.map((v) => `"${v.replace(/[\\"]/g, (c) => `\\${c}`)}"`).join(",")}}`;
}

/** The posts row a delete reads first; null when it is gone. Throws when the read fails. */
async function readPostFiles(admin: SupabaseClient, postId: string): Promise<PostFiles | null> {
  const { data, error } = await admin
    .from("posts")
    .select("creator_id,cover_url,media_url,trailer_url,slides,collab_brand")
    .eq("id", postId)
    .maybeSingle();
  if (error) throw error;
  return (data as PostFiles | null) ?? null;
}

/**
 * The paths a safety hold or a brand keeps, out of `paths`. Throws when any check can't be read, so
 * nothing is queued (the files stay; that is never the unsafe side).
 * - Child safety (0017's storage hold, as queue_account_storage reads it): a report for child
 *   safety that isn't dismissed and lists the path as evidence.
 * - Any open report that lists the path, or that is about this post: its evidence may still be
 *   copying.
 * - Booked media (0021 is_booked_media, frozen_booked_media): a booked post's files until its
 *   delivery is settled.
 * - A brand's Ad Manager copy (0023) that is not purged and copies from the path.
 */
async function heldPaths(
  admin: SupabaseClient,
  postId: string,
  paths: string[],
): Promise<Set<string>> {
  const { isMissingSchema, frozenPaths } = await import("@/lib/booked-posts.server");
  const held = new Set<string>();
  const want = new Set(paths);

  const { data: reports, error: reportError } = await admin
    .from("content_reports")
    .select("reason,status,evidence_paths")
    .overlaps("evidence_paths", pgArray(paths))
    .neq("status", "dismissed");
  if (reportError) throw reportError;
  for (const r of (reports ?? []) as Array<{
    reason: string;
    status: string;
    evidence_paths: string[] | null;
  }>) {
    if (r.reason !== "child_safety" && r.status !== "open") continue;
    for (const p of r.evidence_paths ?? []) if (want.has(p)) held.add(p);
  }

  const { data: aboutPost, error: aboutError } = await admin
    .from("content_reports")
    .select("id")
    .eq("target_type", "post")
    .eq("target_id", postId)
    .eq("status", "open")
    .limit(1);
  if (aboutError) throw aboutError;
  if ((aboutPost ?? []).length > 0) return want;

  for (const p of await frozenPaths(admin, paths)) held.add(p);

  const { data: copies, error: copyError } = await admin
    .from("brand_ad_copies")
    .select("source_paths")
    .overlaps("source_paths", pgArray(paths))
    .neq("status", "purged");
  if (copyError && !isMissingSchema(copyError)) throw copyError;
  for (const c of (copies ?? []) as Array<{ source_paths: string[] | null }>) {
    for (const p of c.source_paths ?? []) if (want.has(p)) held.add(p);
  }
  return held;
}

/**
 * Queues a deleted post's files (DELETE_POST_FILES) for the storage cleanup worker, which still
 * refuses a path another post uses and frozen booked media when it runs. Returns the queued paths.
 */
export async function queueDeletedPostFiles(
  admin: SupabaseClient,
  userId: string,
  postId: string,
  files: PostFiles,
): Promise<string[]> {
  const { NORM_TRAILER, PUBLIC_BUCKET, storagePath } = await import("@/lib/reports.server");
  const paths = deletedPostPaths(userId, files, storagePath, NORM_TRAILER);
  if (paths.length === 0) return [];
  const held = await heldPaths(admin, postId, paths);
  const free = paths.filter((p) => !held.has(p));
  if (held.size > 0) {
    console.info("[posts] deleted post's files kept by a hold", postId, [...held]);
  }
  if (free.length === 0) return [];
  const { error } = await admin.from("storage_cleanup_queue").upsert(
    free.map((path) => ({ bucket_id: PUBLIC_BUCKET, path })),
    { onConflict: "bucket_id,path", ignoreDuplicates: true },
  );
  if (error) throw error;
  console.info("[posts] deleted post's files queued", postId, free.length);
  return free;
}

/**
 * deletePost (create-v3 3.6): the creator's own delete through deleteOwnPost (never refused for a
 * booked post; a suspended account is refused on every post; a post that is gone answers `gone`),
 * then, with DELETE_POST_FILES, the files of a post that wasn't a paid partnership are queued.
 * Only when deleteOwnPost answered `booked: false` and the post named no brand: a self-declared
 * deal may be an older delivery the brand still points at, and a booked post's files are released
 * only by release_booked_files. A failed read or queue never fails the delete: the files stay.
 */
export async function deletePostForUser(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  postId: string,
  withdraw: Withdraw,
  opts: { files?: boolean } = {},
): Promise<DeleteOutcome> {
  const { deleteOwnPost } = await import("@/lib/booked-posts.server");
  let files: PostFiles | null = null;
  if (opts.files ?? DELETE_POST_FILES) {
    try {
      files = await readPostFiles(admin, postId);
    } catch (e) {
      console.warn("[posts] files not read before a delete", postId, errorMessage(e));
    }
  }
  const outcome = await deleteOwnPost(supabase, admin, userId, postId, withdraw);
  if (
    files &&
    !outcome.booked &&
    !outcome.gone &&
    files.creator_id === userId &&
    !files.collab_brand?.trim()
  ) {
    try {
      await queueDeletedPostFiles(admin, userId, postId, files);
    } catch (e) {
      console.error("[posts] deleted post's files not queued", postId, errorMessage(e));
    }
  }
  return outcome;
}

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  const m = e && typeof e === "object" ? (e as { message?: unknown }).message : null;
  return typeof m === "string" ? m : String(e);
}
