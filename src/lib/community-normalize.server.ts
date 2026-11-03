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
// between the check and the post. The length is read from what a player plays, not only from the
// file's own header (attack review ATK-M1): exactly one video track, whose length and sample times
// match the original's, at most one sound track no longer than that, and nothing else. What the helper
// re-encoded can still differ from the original in content of the same length: nothing on the server
// can tell, the original stays in media_url, and the post's Report entry reaches a moderator. Closing
// that needs the owner's approval of a re-encode, or no community path (an owner decision; BUILD-NOTES).
//
// One helper, one live claim (attack review ATK-L1; migration 0027's one_live_claim_per_helper also
// refuses a second one when two requests race), picked at random among the oldest candidates it can
// take, so walking the queue doesn't lead to a chosen post. Skipping a claimed video holds it like a
// refused file; it never marks the video done, so its owner's own normaliser still takes it.
//
// Holds (video_normalization_holds, migration 0027; review R1). A refused re-encode releases its claim,
// so without a hold the same post would be offered again on the next poll, and helpers would download
// and re-encode the same video over and over at the front of the queue. Before the claim goes, a
// refusal of the file holds the post: an hour, then a day, then 30 days (left to its owner's own
// normaliser, which a hold never touches). The queue also holds what it can't take, so the oldest
// such videos never block the newer ones: an original whose length can't be read (6 hours), a booked
// post or an original stored elsewhere (7 days). nextCommunityVideoToNormalize leaves held posts out.
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_VIDEO_BYTES } from "@/lib/media/limits";
import {
  httpRangeReader,
  looksLikeMp4,
  mp4DurationMs,
  mp4Tracks,
  type Mp4Track,
} from "@/lib/media/mp4Duration";
import { UserFacingError } from "@/lib/userFacingError";

export const STAGING_BUCKET = "normalize-staging";
export const PUBLIC_MEDIA_BUCKET = "creator-media";

/** How far the re-encode's length may be from the original's: 1 s, or 3 % of a long video. */
export const DURATION_TOLERANCE = { ms: 1000, ratio: 0.03 } as const;

/** How long a claim lasts: 10 minutes to re-encode and submit. */
export const COMMUNITY_CLAIM_TTL_SEC = 10 * 60;
/** How many of the oldest candidates one claim looks at for one it can take. */
export const COMMUNITY_CANDIDATES = 5;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const HOLDS_TABLE = "video_normalization_holds";
/** How long the queue leaves a post it can't take (review R1). */
export const HOLD_MS = {
  /** The original's length couldn't be read, so no re-encode of it could be checked. */
  unreadable: 6 * HOUR_MS,
  /** A booked post (0021) or an original stored elsewhere: the community never takes one. */
  ineligible: 7 * DAY_MS,
} as const;
/** At most this many held posts are left out of one query (their ids go in the request). */
const MAX_HELD_READ = 200;

export type HoldReason = "refused" | "unreadable" | "ineligible";

/** After the n-th refused re-encode of a post: an hour, then a day, then 30 days each time. */
export function refusalHoldMs(refusals: number): number {
  return refusals <= 1 ? HOUR_MS : refusals === 2 ? DAY_MS : 30 * DAY_MS;
}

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

/** How far a re-encode's length may be from the original's (DURATION_TOLERANCE), in ms. */
function lengthAllowance(sourceMs: number): number {
  return Math.max(DURATION_TOLERANCE.ms, Math.round(sourceMs * DURATION_TOLERANCE.ratio));
}

/** Whether a re-encode's length matches the original's within DURATION_TOLERANCE. */
export function durationMatches(sourceMs: number, outMs: number): boolean {
  return Math.abs(outMs - sourceMs) <= lengthAllowance(sourceMs);
}

/**
 * Why a re-encode's tracks aren't the normaliser's output for an original of `sourceMs` (for the log),
 * or null when they are: one video track whose own length and sample times both match the original's,
 * at most one sound track no longer than that (a source's sound can end early), and nothing else.
 */
export function reencodeTracksProblem(tracks: Mp4Track[] | null, sourceMs: number): string | null {
  if (!tracks) return "tracks unreadable";
  const videos = tracks.filter((t) => t.kind === "vide");
  const sounds = tracks.filter((t) => t.kind === "soun");
  if (videos.length + sounds.length !== tracks.length)
    return "a track that is neither video nor sound";
  if (videos.length !== 1) return `${videos.length} video tracks`;
  if (sounds.length > 1) return `${sounds.length} sound tracks`;
  const video = videos[0]!;
  if (!video.samples) return "no video frames";
  for (const ms of [video.mediaMs, video.samplesMs]) {
    if (ms === null || !durationMatches(sourceMs, ms))
      return `video lasts ${ms ?? "unknown"} ms against ${sourceMs} ms`;
  }
  for (const sound of sounds) {
    for (const ms of [sound.mediaMs, sound.samplesMs]) {
      if (ms === null || ms > sourceMs + lengthAllowance(sourceMs))
        return `sound lasts ${ms ?? "unknown"} ms against ${sourceMs} ms`;
    }
  }
  return null;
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

/** A stored video's tracks (see mp4Tracks) through a 60-second signed URL, or null when unreadable. */
export async function storedVideoTracks(
  admin: SupabaseClient,
  bucket: string,
  path: string,
  size: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Mp4Track[] | null> {
  try {
    const { data } = await admin.storage.from(bucket).createSignedUrl(path, 60);
    if (!data?.signedUrl) return null;
    return await mp4Tracks(httpRangeReader(data.signedUrl, fetchImpl), size);
  } catch (e) {
    console.warn("[normalize] tracks not read", e instanceof Error ? e.message : e);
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

/**
 * Holds a post for the community queue (service role). A refusal adds one to its count; a hold never
 * shortens one already longer. Never throws: without the hold the post is simply offered again.
 */
export async function holdPost(
  admin: SupabaseClient,
  postId: string,
  reason: HoldReason,
  now: number = Date.now(),
): Promise<void> {
  try {
    const { data, error } = await admin
      .from(HOLDS_TABLE)
      .select("refusals,hold_until")
      .eq("post_id", postId)
      .maybeSingle();
    if (error) throw error;
    const prev = data as { refusals?: number; hold_until?: string } | null;
    const refusals = (prev?.refusals ?? 0) + (reason === "refused" ? 1 : 0);
    const wanted = now + (reason === "refused" ? refusalHoldMs(refusals) : HOLD_MS[reason]);
    const until = Math.max(wanted, Date.parse(prev?.hold_until ?? "") || 0);
    const { error: upErr } = await admin.from(HOLDS_TABLE).upsert(
      {
        post_id: postId,
        reason,
        refusals,
        hold_until: new Date(until).toISOString(),
        updated_at: new Date(now).toISOString(),
      },
      { onConflict: "post_id" },
    );
    if (upErr) throw upErr;
  } catch (e) {
    console.warn("[normalize] hold not recorded", reason, e instanceof Error ? e.message : e);
  }
}

/** Posts the queue leaves out now (the newest holds first, at most MAX_HELD_READ). Empty on a failure. */
export async function heldPostIds(
  admin: SupabaseClient,
  now: number = Date.now(),
): Promise<string[]> {
  const { data, error } = await admin
    .from(HOLDS_TABLE)
    .select("post_id")
    .gt("hold_until", new Date(now).toISOString())
    .order("hold_until", { ascending: false })
    .limit(MAX_HELD_READ);
  if (error) {
    console.warn("[normalize] holds not read", error.message);
    return [];
  }
  return ((data ?? []) as { post_id: string }[]).map((h) => h.post_id);
}

/** What a helper's worker gets: one claimed video, or nothing to do. */
export type CommunityClaim =
  | { post: null }
  | {
      post: {
        id: string;
        source_url: string;
        claim_token: string;
        staging_bucket: string;
        staging_path: string;
      };
    };

/**
 * Claims the oldest un-normalised Video or Reel of another creator that no one holds a claim on and
 * the queue doesn't hold, for `helperId` (a Premium member; the caller checks). `admin` is the
 * service-role client. Records the original's size and length on the claim and answers a 10-minute
 * signed download URL and the claim's staging path.
 */
export async function claimNextCommunityVideo(
  admin: SupabaseClient,
  helperId: string,
  opts: { fetchImpl?: typeof fetch; now?: number; random?: () => number } = {},
): Promise<CommunityClaim> {
  const now = opts.now ?? Date.now();
  // Expired claims go (with what their helpers staged), so their posts become claimable again.
  await purgeExpiredClaims(admin, now);

  const { data: activeClaims, error: claimsErr } = await admin
    .from("video_normalization_claims")
    .select("post_id,claimed_by,expires_at");
  if (claimsErr) throw claimsErr;
  const live = (activeClaims ?? []) as {
    post_id: string;
    claimed_by: string;
    expires_at: string;
  }[];
  // One live claim per helper (attack review ATK-L1): the next one comes once this one is submitted,
  // skipped or expired. 0027's trigger refuses a second one when two requests race.
  if (live.some((c) => c.claimed_by === helperId && Date.parse(c.expires_at) > now)) {
    return { post: null };
  }
  const excluded = new Set<string>([
    ...live.map((c) => c.post_id),
    ...(await heldPostIds(admin, now)),
  ]);

  // PostgREST refuses an empty list: an id no post has stands in when nothing is left out.
  const leftOut = excluded.size > 0 ? [...excluded] : ["00000000-0000-0000-0000-000000000000"];
  const { data: candidates, error } = await admin
    .from("posts")
    .select("id,media_url,creator_id,duration_ms")
    .neq("creator_id", helperId)
    .in("type", ["Video", "Reel"])
    .eq("video_normalized", false)
    .not("media_url", "is", null)
    .not("id", "in", `(${leftOut.join(",")})`)
    .order("created_at", { ascending: true })
    .limit(COMMUNITY_CANDIDATES);
  if (error) throw error;
  // duration_ms is 0025's column.
  const rows = (candidates ?? []) as {
    id: string;
    media_url: string;
    creator_id: string;
    duration_ms: number | null;
  }[];
  if (!rows.length) return { post: null };
  // In a random order (Fisher-Yates), so a helper can't walk the queue to a post they chose.
  const random = opts.random ?? Math.random;
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  }
  const { data: bookedRows } = await admin
    .from("post_bookings")
    .select("post_id")
    .in(
      "post_id",
      rows.map((r) => r.id),
    );
  const booked = new Set(((bookedRows ?? []) as { post_id: string }[]).map((b) => b.post_id));

  for (const post of rows) {
    // A booked post keeps the files its brand reviewed (0021); an original elsewhere isn't ours.
    if (booked.has(post.id) || /^https?:\/\//.test(post.media_url)) {
      await holdPost(admin, post.id, "ineligible", now);
      continue;
    }
    // The original's size and length, which the re-encode is checked against. A video whose length
    // can't be read is left to its owner's own normaliser for a while.
    let meta: { size: number; mimetype: string } | null = null;
    try {
      meta = await objectMeta(admin, PUBLIC_MEDIA_BUCKET, post.media_url);
    } catch {
      /* size lookup is best-effort */
    }
    const durationMs =
      post.duration_ms && post.duration_ms > 0
        ? post.duration_ms
        : meta
          ? await storedVideoDurationMs(
              admin,
              PUBLIC_MEDIA_BUCKET,
              post.media_url,
              meta.size,
              opts.fetchImpl,
            )
          : null;
    if (!durationMs) {
      await holdPost(admin, post.id, "unreadable", now);
      continue;
    }

    // Insert claim atomically. If a concurrent helper grabbed the same post between the select and
    // insert, the primary-key conflict aborts us and the next poll will pick a different post.
    const { data: claim, error: cErr } = await admin
      .from("video_normalization_claims")
      .insert({
        post_id: post.id,
        claimed_by: helperId,
        source_size: meta?.size ?? null,
        source_duration_ms: durationMs,
        expires_at: new Date(now + COMMUNITY_CLAIM_TTL_SEC * 1000).toISOString(),
      })
      .select("claim_token")
      .single();
    const token = (claim as { claim_token?: string } | null)?.claim_token;
    if (cErr || !token) {
      if (cErr) console.warn("[normalize] claim not taken", cErr.message);
      return { post: null };
    }

    // A short-lived signed download URL scoped to this job, never the raw storage path. Only Premium
    // members reach this (the caller's gate), so it can't bypass the paywall on the original.
    const { data: signed } = await admin.storage
      .from(PUBLIC_MEDIA_BUCKET)
      .createSignedUrl(post.media_url, COMMUNITY_CLAIM_TTL_SEC);
    if (!signed?.signedUrl) {
      await admin.from("video_normalization_claims").delete().eq("post_id", post.id);
      return { post: null };
    }
    return {
      post: {
        id: post.id,
        source_url: signed.signedUrl,
        claim_token: token,
        // The one place this claim may upload its result (private; migration 0027).
        staging_bucket: STAGING_BUCKET,
        staging_path: stagingPath(helperId, post.id, token),
      },
    };
  }
  return { post: null };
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
  // The file itself failed a check: the post is held before its claim goes (review R1), so it isn't
  // offered again on the next poll.
  const refuseFile = async (why: string): Promise<never> => {
    await holdPost(admin, postId, "refused", now);
    return refuse(why);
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
  if (meta.mimetype !== "video/mp4") return refuseFile("staged file is not video/mp4");
  const src = claim.source_size && claim.source_size > 0 ? claim.source_size : null;
  const min = Math.max(4096, src ? Math.floor(src * 0.1) : 0);
  const max = Math.min(MAX_VIDEO_BYTES, src ? src * 2 : MAX_VIDEO_BYTES);
  if (meta.size < min || meta.size > max) return refuseFile("staged size out of range");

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
    return refuseFile("copy is not an MP4");
  }
  const outMs = await storedVideoDurationMs(admin, PUBLIC_MEDIA_BUCKET, dest, meta.size, fetchImpl);
  if (outMs === null || !durationMatches(claim.source_duration_ms, outMs)) {
    await discardCopy();
    return refuseFile(`length ${outMs ?? "unknown"} ms against ${claim.source_duration_ms} ms`);
  }
  // The header is the helper's own claim: read what a player plays (attack review ATK-M1).
  const tracks = await storedVideoTracks(admin, PUBLIC_MEDIA_BUCKET, dest, meta.size, fetchImpl);
  const trackProblem = reencodeTracksProblem(tracks, claim.source_duration_ms);
  if (trackProblem) {
    await discardCopy();
    return refuseFile(trackProblem);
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

/**
 * The helper's worker gives a claimed video up (it couldn't encode it). The post is held like a
 * refused file (an hour, a day, then 30 days) and the claim and anything staged go. It is never marked
 * done (attack review ATK-L1: a helper holding every claim could mark every video done, and its
 * owner's own normaliser takes only videos not done). `admin` is the service-role client; `helperId`
 * comes from the verified JWT.
 */
export async function skipCommunityVideo(
  admin: SupabaseClient,
  helperId: string,
  postId: string,
  claimToken: string,
  now: number = Date.now(),
): Promise<{ ok: true }> {
  const { data, error } = await admin
    .from("video_normalization_claims")
    .select("claimed_by,claim_token,expires_at")
    .eq("post_id", postId)
    .maybeSingle();
  if (error) {
    console.error("[normalize] claim read failed", error);
    throw new UserFacingError(NORMALIZE_WORDS.failed, "unavailable");
  }
  const claim = data as { claimed_by: string; claim_token: string; expires_at: string } | null;
  if (!claim || claim.claimed_by !== helperId || claim.claim_token !== claimToken) {
    throw new UserFacingError(NORMALIZE_WORDS.noClaim, "not_found");
  }
  // Anything the helper staged for this claim goes with it.
  await removeQuietly(admin, STAGING_BUCKET, [stagingPath(helperId, postId, claimToken)]);
  const expired = Date.parse(claim.expires_at) < now;
  if (!expired) await holdPost(admin, postId, "refused", now);
  const { error: delErr } = await admin
    .from("video_normalization_claims")
    .delete()
    .eq("post_id", postId)
    .eq("claim_token", claimToken);
  if (delErr) console.warn("[normalize] claim not released", delErr.message);
  if (expired) throw new UserFacingError(NORMALIZE_WORDS.noClaim, "not_found");
  return { ok: true };
}
