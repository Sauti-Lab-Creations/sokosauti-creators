// Empties storage_cleanup_queue: the files of deleted creator accounts, of settled booked posts and
// of purged brand ad copies. Server-only.
//
// delete_creator_account_data (migration 0016) queues every object under a deleted creator's paths.
// runStorageCleanup removes the queued files through the Storage API and drops a queue row once its
// object is gone. It touches only queued paths in the buckets listed here.
//
// It takes only rows that are due (next_attempt_at <= now). Before it removes a file it checks again
// that the file is not in use; such a row is dropped and the file stays. In creator-media: no post
// uses the path, and no booked post holds it (frozen_booked_media, migration 0021: a booked post's
// files stay until its delivery is settled). In brand-ads: no copy that is not purged lists it
// (brand_ad_paths_in_use, migration 0023). A failed row is kept and pushed back: 10 minutes,
// doubling with each earlier attempt, at most a day. Rows are never deleted on a failure.
//
// release_booked_files queues a settled booked post's files here, and purge_brand_ad_copy a purged
// copy's (runBookedPostSteps, which also sends the withdraw outbox and runs the brand-ad upkeep); the
// route runs it before each pass. From migration 0026 (owner decision D7) the release also lets go of
// an approved post the creator deleted once the brand's 12-month rights window is over or its licence
// ended early, and keeps any file a report or a brand copy being made still needs.
//
// STORAGE_CLEANUP_BUCKETS must match the CHECK on storage_cleanup_queue (0016, widened by 0023), and
// ACCOUNT_STORAGE_BUCKETS the bucket list in queue_account_storage (an account's own files: never
// brand-ads). tests/account/creatorDeletionMigration.test.ts reads all of them.

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  frozenPaths,
  noRelease,
  releaseBookedFiles,
  runWithdrawOutbox,
  type ReleaseResult,
  type Withdraw,
} from "@/lib/booked-posts.server";
import { brandAdPathsInUse, type BrandAdUpkeepResult } from "@/lib/brand-ads.server";

export const STORAGE_CLEANUP_BUCKETS = ["creator-media", "brand-ads"] as const;
/** The buckets that hold an account's own files (queue_account_storage, migration 0016). */
export const ACCOUNT_STORAGE_BUCKETS = ["creator-media"] as const;
export const STORAGE_CLEANUP_BATCH = 200;

const MAX_ERROR_LENGTH = 300;
const RETRY_BASE_MS = 10 * 60_000;
const RETRY_MAX_MS = 24 * 60 * 60_000;

export interface StorageCleanupResult {
  scanned: number;
  removed: number;
  /** Rows dropped without removing their file, because a post or a booked post still holds it. */
  referenced: number;
  kept: number;
}

interface QueueRow {
  id: string;
  bucket_id: string;
  path: string;
  attempts: number | null;
}

function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/");
  return slash >= 0
    ? { dir: path.slice(0, slash), name: path.slice(slash + 1) }
    : { dir: "", name: path };
}

function errorText(e: unknown): string {
  const message =
    e instanceof Error
      ? e.message
      : typeof (e as { message?: unknown } | null)?.message === "string"
        ? (e as { message: string }).message
        : "unknown error";
  return message.slice(0, MAX_ERROR_LENGTH);
}

/**
 * When a row that failed is due again: now + least(10 minutes * 2^attempts, 1 day), where
 * attempts is the count before this failure (the SQL side's UPDATE reads the old value too).
 */
export function nextAttemptAt(attempts: number, now: number = Date.now()): string {
  const delay = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attempts), RETRY_MAX_MS);
  return new Date(now + delay).toISOString();
}

async function recordFailure(admin: SupabaseClient, row: QueueRow, message: string): Promise<void> {
  const attempts = row.attempts ?? 0;
  await admin
    .from("storage_cleanup_queue")
    .update({
      attempts: attempts + 1,
      last_error: message.slice(0, MAX_ERROR_LENGTH),
      next_attempt_at: nextAttemptAt(attempts),
    })
    .eq("id", row.id);
}

/** A PostgREST or() value in double quotes, so the dots and commas of a path stay literal. */
function quoted(value: string): string {
  return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

/**
 * True when a post uses the path as its cover, media, trailer or one of its slides. The deleted
 * account's own posts went in the transaction that queued the path, so any post found here is
 * another account's. Throws when the lookup fails, so the caller keeps the row.
 */
async function usedByAPost(admin: SupabaseClient, path: string): Promise<boolean> {
  const p = quoted(path);
  const { data, error } = await admin
    .from("posts")
    .select("id")
    .or(`cover_url.eq.${p},media_url.eq.${p},trailer_url.eq.${p},slides.cs.{${p}}`)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** True when the object is no longer listed in its folder. A failed listing counts as present. */
async function isGone(admin: SupabaseClient, bucket: string, path: string): Promise<boolean> {
  const { dir, name } = splitPath(path);
  const { data, error } = await admin.storage.from(bucket).list(dir, { search: name, limit: 100 });
  if (error) return false;
  return !(data ?? []).some((f) => f.name === name);
}

/**
 * One pass over the queue: up to STORAGE_CLEANUP_BATCH due rows, earliest next_attempt_at first,
 * in the listed buckets only. A row whose file a post still uses is deleted and the file stays. A
 * row whose object is gone is deleted. Anything else stays, with its attempt count, last error and
 * next attempt time, for a later pass.
 */
export async function runStorageCleanup(admin: SupabaseClient): Promise<StorageCleanupResult> {
  const { data, error } = await admin
    .from("storage_cleanup_queue")
    .select("id, bucket_id, path, attempts")
    .in("bucket_id", [...STORAGE_CLEANUP_BUCKETS])
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at", { ascending: true })
    .order("queued_at", { ascending: true })
    .limit(STORAGE_CLEANUP_BATCH);
  if (error) throw error;

  // The query filters by bucket; this refuses any row that is not on the list all the same.
  const listed = new Set<string>(STORAGE_CLEANUP_BUCKETS);
  const rows = ((data ?? []) as QueueRow[]).filter((r) => listed.has(r.bucket_id));
  const result: StorageCleanupResult = { scanned: rows.length, removed: 0, referenced: 0, kept: 0 };

  for (const bucket of STORAGE_CLEANUP_BUCKETS) {
    const inBucket = rows.filter((r) => r.bucket_id === bucket);
    if (!inBucket.length) continue;
    const brandAds = bucket === "brand-ads";
    // Files a booked post holds, or (brand-ads) a live copy lists: one call for the batch. Unknown
    // means none may go yet.
    let frozen: Set<string>;
    try {
      const paths = inBucket.map((r) => r.path);
      frozen = brandAds ? await brandAdPathsInUse(admin, paths) : await frozenPaths(admin, paths);
    } catch (e) {
      for (const row of inBucket) {
        await recordFailure(
          admin,
          row,
          `${brandAds ? "brand ad copy" : "booked media"} check failed: ${errorText(e)}`,
        );
        result.kept += 1;
      }
      continue;
    }
    const free: QueueRow[] = [];
    for (const row of inBucket) {
      if (frozen.has(row.path)) {
        // A booked post's file, kept until its delivery is settled (the release step queues it
        // again then), or a brand's copy that is still kept (its purge queues it again).
        console.warn(
          `[storage-cleanup] kept ${bucket}/${row.path}: ${brandAds ? "a brand's copy" : "a booked post"} holds it`,
        );
        await admin.from("storage_cleanup_queue").delete().eq("id", row.id);
        result.referenced += 1;
        continue;
      }
      // Posts never point into brand-ads.
      if (brandAds) {
        free.push(row);
        continue;
      }
      let inUse: boolean;
      try {
        inUse = await usedByAPost(admin, row.path);
      } catch (e) {
        await recordFailure(admin, row, `reference check failed: ${errorText(e)}`);
        result.kept += 1;
        continue;
      }
      if (inUse) {
        // A live post of another account uses the file: it stays, and the row goes.
        console.warn(`[storage-cleanup] kept ${bucket}/${row.path}: a post still uses it`);
        await admin.from("storage_cleanup_queue").delete().eq("id", row.id);
        result.referenced += 1;
        continue;
      }
      free.push(row);
    }
    if (free.length === 0) continue;

    const { error: removeError } = await admin.storage.from(bucket).remove(free.map((r) => r.path));

    for (const row of free) {
      // The batch failed as a whole: try each path on its own, so one rejected path fails only its
      // own row.
      let rowError = removeError;
      if (removeError && free.length > 1) {
        ({ error: rowError } = await admin.storage.from(bucket).remove([row.path]));
      }
      if (rowError) {
        await recordFailure(admin, row, errorText(rowError));
        result.kept += 1;
      } else if (await isGone(admin, bucket, row.path)) {
        await admin.from("storage_cleanup_queue").delete().eq("id", row.id);
        result.removed += 1;
      } else {
        await recordFailure(admin, row, "object still listed after remove");
        result.kept += 1;
      }
    }
  }
  return result;
}

export interface BookedPostStepsResult {
  /** Withdraws SokoSauti confirmed, and those that failed (tried again in 10 minutes). */
  withdrawn: number;
  withdrawFailed: number;
  /** Deliveries whose files were queued (release.released). */
  released: number;
  /** The release step's counts: why it released, and what it held or kept for the brand (0026). */
  release: ReleaseResult;
  /** The brand-ad upkeep (asset.blocked outbox, assets.known, O2 backstop), when it ran. */
  brandAds: BrandAdUpkeepResult | null;
}

/**
 * The booked-post steps of the 10-minute pass (AD-SPEC 4.5): the withdraw outbox, the brand-ad
 * upkeep (`brandAdUpkeep`, before the release, so a copy purged now frees its post's files in the
 * same pass), then the release of settled deliveries' files into the queue. Each step fails on its
 * own: an error is logged and the next one runs.
 */
export async function runBookedPostSteps(
  admin: SupabaseClient,
  withdraw: Withdraw,
  brandAdUpkeep?: (admin: SupabaseClient) => Promise<BrandAdUpkeepResult>,
): Promise<BookedPostStepsResult> {
  const result: BookedPostStepsResult = {
    withdrawn: 0,
    withdrawFailed: 0,
    released: 0,
    release: noRelease(),
    brandAds: null,
  };
  try {
    const outbox = await runWithdrawOutbox(admin, withdraw);
    result.withdrawn = outbox.sent;
    result.withdrawFailed = outbox.failed;
  } catch (e) {
    console.error("[storage-cleanup] withdraw outbox failed", errorText(e));
  }
  if (brandAdUpkeep) {
    try {
      result.brandAds = await brandAdUpkeep(admin);
    } catch (e) {
      console.error("[storage-cleanup] brand-ad upkeep failed", errorText(e));
    }
  }
  try {
    result.release = await releaseBookedFiles(admin);
    result.released = result.release.released;
  } catch (e) {
    console.error("[storage-cleanup] release failed", errorText(e));
  }
  return result;
}
