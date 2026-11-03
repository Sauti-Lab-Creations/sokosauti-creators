// Server-only rules for the community video normaliser (posts.functions.ts:
// nextCommunityVideoToNormalize, submitCommunityNormalizedMedia, markCommunityVideoUnprocessable).
//
// A Premium helper's browser re-encodes another creator's older, laggy video to constant 30 fps. Since
// security week 1 (audit CR-S3, migration 0027) the helper never keeps write access to a file a post
// plays:
//   1. The claim (service role) records the original's length (`source_duration_ms`) and hands the
//      helper one staging path, <helper>/<post>/<claim token>.mp4, in the private normalize-staging
//      bucket. Storage lets the helper upload there once, only while holding that claim
//      (normalize_staging_path_ok), and never change or delete it.
//   2. acceptCommunityNormalized (service role) checks the claim, that the post is still an
//      un-normalised Video or Reel of someone else's and not booked, and the staged file's size and
//      type; copies it into the post OWNER's own folder; checks the copy (an MP4 as long as the original,
//      within DURATION_TOLERANCE); points the post's trailer_url at the copy (media_url, the original,
//      stays for rollback); and removes the staged file and the claim.
// Every check runs on the owner-folder copy, which the helper can't touch, so nothing can be swapped
// between the check and the post. What the helper re-encoded can still differ from the original in
// content of the same length: the original stays in media_url, and the post's Report entry reaches a
// moderator (see BUILD-NOTES).
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_VIDEO_BYTES } from "@/lib/media/limits";
import { httpRangeReader, looksLikeMp4, mp4DurationMs } from "@/lib/media/mp4Duration";
import { UserFacingError } from "@/lib/userFacingError";

export const STAGING_BUCKET = "normalize-staging";
export const PUBLIC_MEDIA_BUCKET = "creator-media";

/** How far the re-encode's length may be from the original's: 1 s, or 3 % of a long video. */
export const DURATION_TOLERANCE = { ms: 1000, ratio: 0.03 } as const;

/** The background worker reads none of these; they are plain in case a screen ever shows one. */
export const NORMALIZE_WORDS = {
  premiumOnly: "Community smoothing is for Premium members.",
  noClaim: "That video is no longer yours to smooth.",
  rejected: "That smoothed video couldn't be used.",
  failed: "Couldn't save the smoothed video. It will be tried again later.",
} as const;

type ProfileReader = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => { maybeSingle: () => Promise<{ data: unknown }> };
    };
  };
};

export async function assertCommunityHelper(supabase: unknown, userId: string): Promise<void> {
  const client = supabase as ProfileReader;
  // profiles.is_premium mirrors the lifecycle row (true while its plan is
  // Premium, renewal window and grace included). premium_expires_at is the
  // period end, which a card renewal may pass before the payment lands.
  const { data } = await client
    .from("profiles")
    .select("is_premium")
    .eq("id", userId)
    .maybeSingle();
  const me = data as { is_premium?: boolean } | null;
  if (!me?.is_premium) throw new UserFacingError(NORMALIZE_WORDS.premiumOnly, "forbidden");
}

/** The one path a claim lets its helper upload to (migration 0027's normalize_staging_path_ok). */
export function stagingPath(helperId: string, postId: string, claimToken: string): string {
  return `${helperId}/${postId}/${claimToken}.mp4`;
}

/** Whether a re-encode's length matches the original's within DURATION_TOLERANCE. */
export function durationMatches(sourceMs: number, outMs: number): boolean {
  const allowed = Math.max(DURATION_TOLERANCE.ms, Math.round(sourceMs * DURATION_TOLERANCE.ratio));
  return Math.abs(outMs - sourceMs) <= allowed;
}

/** A stored object's size and type from its listing, or null when it isn't there. */
export async function objectMeta(
  admin: SupabaseClient,
  bucket: string,
  path: string,
): Promise<{ size: number; mimetype: string } | null> {
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash) : "";
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const { data, error } = await admin.storage.from(bucket).list(dir, { search: name, limit: 10 });
  if (error) throw error;
  const meta = ((data ?? []) as { name: string; metadata: Record<string, unknown> | null }[]).find(
    (o) => o.name === name,
  )?.metadata;
  if (!meta) return null;
  const size = Number(meta.size ?? NaN);
  const mimetype = String(meta.mimetype ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  return Number.isFinite(size) ? { size, mimetype } : null;
}

/**
 * A stored video's length in ms, read from its MP4 boxes through a 60-second signed URL (a few small
 * range reads), or null when it can't be read.
 */
export async function storedVideoDurationMs(
  admin: SupabaseClient,
  bucket: string,
  path: string,
  size: number,
  fetchImpl: typeof fetch = fetch,
): Promise<number | null> {
  try {
    const { data } = await admin.storage.from(bucket).createSignedUrl(path, 60);
    if (!data?.signedUrl) return null;
    return await mp4DurationMs(httpRangeReader(data.signedUrl, fetchImpl), size);
  } catch (e) {
    console.warn("[normalize] length not read", e instanceof Error ? e.message : e);
    return null;
  }
}

/** The first bytes of a stored file through a signed URL, or empty. */
async function storedHead(
  admin: SupabaseClient,
  bucket: string,
  path: string,
  fetchImpl: typeof fetch,
): Promise<Uint8Array> {
  try {
    const { data } = await admin.storage.from(bucket).createSignedUrl(path, 60);
    if (!data?.signedUrl) return new Uint8Array(0);
    return await httpRangeReader(data.signedUrl, fetchImpl)(0, 16);
  } catch {
    return new Uint8Array(0);
  }
}

/** Removes files with the service role; a failure is logged and never fails the caller. */
export async function removeQuietly(
  admin: SupabaseClient,
  bucket: string,
  paths: string[],
): Promise<void> {
  if (!paths.length) return;
  try {
    const { error } = await admin.storage.from(bucket).remove(paths);
    if (error) console.warn("[normalize] files not removed", bucket, paths.length, error.message);
  } catch (e) {
    console.warn(
      "[normalize] files not removed",
      bucket,
      paths.length,
      e instanceof Error ? e.message : e,
    );
  }
}

/** Expired claims go, with whatever their helpers staged (the bucket is private; this is tidiness). */
export async function purgeExpiredClaims(
  admin: SupabaseClient,
  now: number = Date.now(),
): Promise<void> {
  const cutoff = new Date(now).toISOString();
  const { data, error } = await admin
    .from("video_normalization_claims")
    .delete()
    .lt("expires_at", cutoff)
    .select("post_id,claimed_by,claim_token");
  if (error) {
    console.warn("[normalize] expired claims not purged", error.message);
    return;
  }
  const rows = (data ?? []) as { post_id: string; claimed_by: string; claim_token: string }[];
  await removeQuietly(
    admin,
    STAGING_BUCKET,
    rows.map((c) => stagingPath(c.claimed_by, c.post_id, c.claim_token)),
  );
}

type Claim = {
  post_id: string;
  claimed_by: string;
  claim_token: string;
  expires_at: string;
  source_size: number | null;
  source_duration_ms: number | null;
};
type Post = {
  id: string;
  creator_id: string;
  type: string;
  video_normalized: boolean;
};

export type AcceptResult = { ok: true; skipped?: true };

/**
 * Takes a helper's staged re-encode for `postId` (see the file's head). `admin` is the service-role
 * client; `helperId` comes from the verified JWT. Refusals throw a UserFacingError; a post that no
 * longer needs it answers `skipped`. Whatever happens, the staged file and the claim are gone after
 * (but for a claim that isn't the caller's), and a copy that wasn't used is removed.
 */
export async function acceptCommunityNormalized(
  admin: SupabaseClient,
  helperId: string,
  postId: string,
  claimToken: string,
  opts: { fetchImpl?: typeof fetch; now?: number } = {},
): Promise<AcceptResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now();
  const staged = stagingPath(helperId, postId, claimToken);

  const { data: claimRow, error: claimErr } = await admin
    .from("video_normalization_claims")
    .select("post_id,claimed_by,claim_token,expires_at,source_size,source_duration_ms")
    .eq("post_id", postId)
    .maybeSingle();
  if (claimErr) {
    console.error("[normalize] claim read failed", claimErr);
    throw new UserFacingError(NORMALIZE_WORDS.failed, "unavailable");
  }
  const claim = claimRow as Claim | null;
  // Someone else's claim (or none): nothing of it is touched. Only the caller's own staging is tidied.
  if (!claim || claim.claimed_by !== helperId || claim.claim_token !== claimToken) {
    await removeQuietly(admin, STAGING_BUCKET, [staged]);
    throw new UserFacingError(NORMALIZE_WORDS.noClaim, "not_found");
  }

  const release = async () => {
    await removeQuietly(admin, STAGING_BUCKET, [staged]);
    const { error } = await admin
      .from("video_normalization_claims")
      .delete()
      .eq("post_id", postId)
      .eq("claim_token", claimToken);
    if (error) console.warn("[normalize] claim not released", error.message);
  };
  const refuse = async (why: string, words: string = NORMALIZE_WORDS.rejected): Promise<never> => {
    console.warn("[normalize] community submission refused", why);
    await release();
    throw new UserFacingError(words, "refused");
  };

  if (Date.parse(claim.expires_at) < now) return refuse("claim expired", NORMALIZE_WORDS.noClaim);
  // Claims made before migration 0027 have no source length to check against.
  if (!claim.source_duration_ms) return refuse("claim has no source length");

  const { data: postRow, error: postErr } = await admin
    .from("posts")
    .select("id,creator_id,type,video_normalized")
    .eq("id", postId)
    .maybeSingle();
  if (postErr) {
    console.error("[normalize] post read failed", postErr);
    throw new UserFacingError(NORMALIZE_WORDS.failed, "unavailable");
  }
  const post = postRow as Post | null;
  if (!post) return refuse("post gone", NORMALIZE_WORDS.noClaim);
  if (post.creator_id === helperId) return refuse("own post (the own normaliser handles it)");
  if (post.video_normalized || (post.type !== "Video" && post.type !== "Reel")) {
    await release();
    return { ok: true, skipped: true };
  }
  // A booked post keeps the files its brand reviewed (0021); the community never touches one.
  const { data: booked, error: bookedErr } = await admin
    .from("post_bookings")
    .select("post_id")
    .eq("post_id", postId)
    .limit(1);
  if (bookedErr) {
    console.error("[normalize] booking read failed", bookedErr);
    throw new UserFacingError(NORMALIZE_WORDS.failed, "unavailable");
  }
  if ((booked ?? []).length) {
    await release();
    return { ok: true, skipped: true };
  }

  // The staged file: an MP4 of a plausible re-encode size.
  let meta: { size: number; mimetype: string } | null;
  try {
    meta = await objectMeta(admin, STAGING_BUCKET, staged);
  } catch (e) {
    console.error("[normalize] staged file not listed", e);
    throw new UserFacingError(NORMALIZE_WORDS.failed, "unavailable");
  }
  if (!meta) return refuse("nothing staged");
  if (meta.mimetype !== "video/mp4") return refuse("staged file is not video/mp4");
  const src = claim.source_size && claim.source_size > 0 ? claim.source_size : null;
  const min = Math.max(4096, src ? Math.floor(src * 0.1) : 0);
  const max = Math.min(MAX_VIDEO_BYTES, src ? src * 2 : MAX_VIDEO_BYTES);
  if (meta.size < min || meta.size > max) return refuse("staged size out of range");

  // Into the owner's own folder, where the helper has no write access. Every check below reads this copy.
  const dest = `${post.creator_id}/${now}-norm.mp4`;
  const { error: copyErr } = await admin.storage
    .from(STAGING_BUCKET)
    .copy(staged, dest, { destinationBucket: PUBLIC_MEDIA_BUCKET });
  if (copyErr) {
    console.error("[normalize] copy into the owner's folder failed", copyErr);
    await release();
    throw new UserFacingError(NORMALIZE_WORDS.failed, "unavailable");
  }
  const discardCopy = () => removeQuietly(admin, PUBLIC_MEDIA_BUCKET, [dest]);

  const head = await storedHead(admin, PUBLIC_MEDIA_BUCKET, dest, fetchImpl);
  if (!looksLikeMp4(head)) {
    await discardCopy();
    return refuse("copy is not an MP4");
  }
  const outMs = await storedVideoDurationMs(admin, PUBLIC_MEDIA_BUCKET, dest, meta.size, fetchImpl);
  if (outMs === null || !durationMatches(claim.source_duration_ms, outMs)) {
    await discardCopy();
    return refuse(`length ${outMs ?? "unknown"} ms against ${claim.source_duration_ms} ms`);
  }

  // Only a post still waiting for it: the owner's own normaliser may have finished meanwhile.
  const { data: updated, error: updErr } = await admin
    .from("posts")
    .update({ trailer_url: dest, video_normalized: true })
    .eq("id", postId)
    .eq("video_normalized", false)
    .select("id");
  if (updErr) {
    console.error("[normalize] post not pointed at the copy", updErr);
    await discardCopy();
    await release();
    throw new UserFacingError(NORMALIZE_WORDS.failed, "unavailable");
  }
  await release();
  if (!(updated ?? []).length) {
    await discardCopy();
    return { ok: true, skipped: true };
  }
  return { ok: true };
}
