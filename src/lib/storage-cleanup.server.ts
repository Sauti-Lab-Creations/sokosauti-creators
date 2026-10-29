// Empties storage_cleanup_queue: the files of deleted creator accounts. Server-only.
//
// delete_creator_account_data (migration 0016) queues every object under a deleted creator's paths.
// runStorageCleanup removes the queued files through the Storage API and drops a queue row once its
// object is gone. It touches only queued paths in the buckets listed here.
//
// STORAGE_CLEANUP_BUCKETS must match the CHECK on storage_cleanup_queue and the bucket list in
// delete_creator_account_data. tests/account/creatorDeletionMigration.test.ts reads all three.

import type { SupabaseClient } from "@supabase/supabase-js";

export const STORAGE_CLEANUP_BUCKETS = ["creator-media"] as const;
export const STORAGE_CLEANUP_BATCH = 200;

const MAX_ERROR_LENGTH = 300;

export interface StorageCleanupResult {
  scanned: number;
  removed: number;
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

async function recordFailure(admin: SupabaseClient, row: QueueRow, message: string): Promise<void> {
  await admin
    .from("storage_cleanup_queue")
    .update({ attempts: (row.attempts ?? 0) + 1, last_error: message.slice(0, MAX_ERROR_LENGTH) })
    .eq("id", row.id);
}

/** True when the object is no longer listed in its folder. A failed listing counts as present. */
async function isGone(admin: SupabaseClient, bucket: string, path: string): Promise<boolean> {
  const { dir, name } = splitPath(path);
  const { data, error } = await admin.storage.from(bucket).list(dir, { search: name, limit: 100 });
  if (error) return false;
  return !(data ?? []).some((f) => f.name === name);
}

/**
 * One pass over the queue: up to STORAGE_CLEANUP_BATCH rows, oldest first, in the listed buckets
 * only. A row whose object is gone is deleted; anything else stays, with its attempt count and last
 * error, for the next pass.
 */
export async function runStorageCleanup(admin: SupabaseClient): Promise<StorageCleanupResult> {
  const { data, error } = await admin
    .from("storage_cleanup_queue")
    .select("id, bucket_id, path, attempts")
    .in("bucket_id", [...STORAGE_CLEANUP_BUCKETS])
    .order("queued_at", { ascending: true })
    .limit(STORAGE_CLEANUP_BATCH);
  if (error) throw error;

  // The query filters by bucket; this refuses any row that is not on the list all the same.
  const listed = new Set<string>(STORAGE_CLEANUP_BUCKETS);
  const rows = ((data ?? []) as QueueRow[]).filter((r) => listed.has(r.bucket_id));
  const result: StorageCleanupResult = { scanned: rows.length, removed: 0, kept: 0 };

  for (const bucket of STORAGE_CLEANUP_BUCKETS) {
    const inBucket = rows.filter((r) => r.bucket_id === bucket);
    if (inBucket.length === 0) continue;

    const { error: removeError } = await admin.storage
      .from(bucket)
      .remove(inBucket.map((r) => r.path));
    if (removeError) {
      for (const row of inBucket) {
        await recordFailure(admin, row, errorText(removeError));
        result.kept += 1;
      }
      continue;
    }

    for (const row of inBucket) {
      if (await isGone(admin, bucket, row.path)) {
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
