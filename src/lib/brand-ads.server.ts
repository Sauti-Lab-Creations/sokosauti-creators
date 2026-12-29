// The brands' Ad Manager copies (AD-SPEC phase 2: 3.5, 4.3 and 4.5, with the owner's decisions O2
// and D2; migration 0023). Server-only.
//
// SokoSauti owns an ad file's record (ad_assets: rights, review, runs); this app keeps the file: a
// private copy of the creator's delivered files in the brand-ads bucket, made server-side with
// storage.copy from creator-media (no bytes pass through the worker), and its safety state in
// brand_ad_copies. Only the service role reaches either.
//
// POST /api/public/sokosauti/ads (handleSokoSautiAds). SokoSauti signs it the way it signs every
// X-Sync call (creatorsSync.ts callCreators: X-Sync-Timestamp in ms, X-Sync-Signature = sha256= hex
// HMAC of `${timestamp}.${body}` with the shared secret, 5 minutes either way), checked by
// verifySokoSautiRequest. The body is the bound envelope {v: 1, route: "/api/public/sokosauti/ads",
// dir: "sokosauti>creators", request_id, action, ...}: another route or direction is 400 wrong_route,
// a request id seen before 409 replayed (sync_request_log), an action this build doesn't know 400
// unknown_action, never a silent 200.
//   asset.save     {asset_id, deliverable_id, booking_id, source_post_id | null, legacy_paths?,
//                   creator_external_id, brand_user_id, kind}
//                  -> 200 {ok, status: 'ready', media_kind, files: [{role, index, path}]} | {ok, status: 'copying'}
//                     409 not_a_booked_post | not_approved | files_gone | moderated | creator_suspended
//                  A post with no post_bookings row is bound first by the Collabs reconcile for its
//                  creator; 'copying' while SokoSauti can't be asked, legacy_paths for one that's gone.
//                  Only a version the brand approved is copied (licence v2): a row whose review
//                  status lags is reconciled first, a legacy delivery is checked in bookings.list,
//                  and anything else is 409 not_approved (SokoSauti retries an unknown 409).
//   asset.delete   {asset_id, reason: brand_deleted | refunded | expired | admin}
//                  -> 200 {ok, status: 'purged' | 'absent'}; 409 held_for_report
//   asset.preview  {asset_ids: [<= 60], poster_only?}  -> 200 {ok, assets: {id: {poster, files: [{role, index, url}]}}}
//   assets.status  {asset_ids: [<= 200]}               -> 200 {ok, status: {id: copying|ready|failed|purged|absent}}
//   collab.changed {creator_external_id}               -> 200 {ok} after the Collabs reconcile for that creator
// asset.save copies within SAVE_BUDGET_MS (SokoSauti waits 8 s); what is left goes on in the
// storage-cleanup cron (continueCopies) and SokoSauti's next asset.save answers from the row.
//
// The storage-cleanup cron, every 10 minutes (runBrandAdUpkeep, then continueCopies last): the
// asset.blocked outbox to SokoSauti, the hourly assets.known reconcile (copies SokoSauti no longer
// keeps are purged), the O2 backstop (copies of a deleted account are purged 30 days after the
// deletion at the latest) and the request-log prune. Moderation (reports.server.ts) purges the copies
// of a removed post or a suspended creator after their evidence copy and tells SokoSauti;
// brand.deleted (directory-collab.server.ts) purges every copy of the brand.
//
// Everything here works before 0023 is applied: the route answers 404 not_ready (SokoSauti waits and
// counts no attempt, as for a build without the route), and the cron, moderation and brand.deleted
// steps find no table and do nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { isMissingSchema, OUTBOX_SLOW_MS } from "@/lib/booked-posts.server";
import {
  callSokoSautiAds,
  SOKOSAUTI_ADS_PATH,
  verifySokoSautiRequest,
} from "@/lib/sokosauti-sync.server";

export const BRAND_ADS_BUCKET = "brand-ads";
export const SOURCE_BUCKET = "creator-media";
/** asset.save stops copying and answers "copying" after this; SokoSauti waits 8 s for the answer. */
export const SAVE_BUDGET_MS = 6_000;
/** What one cron pass spends on copies that are still going. */
export const CRON_COPY_BUDGET_MS = 20_000;
/** Ad Manager and review previews (AD-SPEC 3.9). */
export const PREVIEW_URL_SECONDS = 600;
/** Tries 10 minutes apart; after that a notice is tried once an hour (OUTBOX_SLOW_MS) and alerted. */
export const NOTICE_MAX_ATTEMPTS = 10;
export const NOTICE_TIMEOUT_MS = 8_000;
/** assets.known asks about a copy at most once an hour, and only once it is an hour old. */
export const KNOWN_EVERY_MS = 3_600_000;
/** Owner decision O2: ads already running with a deleted creator's work finish within 30 days. */
export const CREATOR_DELETED_KEEP_MS = 30 * 24 * 3_600_000;
/** A copy still copying after this is given up (failed) and SokoSauti may ask again. */
export const COPY_STALLED_MS = 2 * 24 * 3_600_000;
export const SYNC_LOG_KEEP_MS = 24 * 3_600_000;
/** How long collab.changed waits for the Collabs reconcile. */
export const RECONCILE_TIMEOUT_MS = 6_000;

const ID_BATCH = 100;

export type CopyRole = "cover" | "media" | "trailer" | "slide";
export type MediaKind = "image" | "carousel" | "video";
export type CopyStatus = "copying" | "ready" | "failed" | "purged";

/** One file of a copy's plan: where it comes from in creator-media and goes to in brand-ads. */
export type PlannedFile = { role: CopyRole; index: number; path: string; source: string };

/**
 * Why asset.save refuses (SokoSauti's copyAnswer maps each one; not_approved, which it doesn't know,
 * it answers as a retry, so a row that lags here never fails a legitimate Save for good).
 */
export type SaveRefusal =
  | "not_a_booked_post"
  | "not_approved"
  | "files_gone"
  | "moderated"
  | "creator_suspended";

/** Why a copy is purged (the CHECK on brand_ad_copies.purged_reason). */
export type PurgeReason =
  | "brand_deleted"
  | "brand_account_deleted"
  | "refunded"
  | "expired"
  | "moderation"
  | "child_safety"
  | "creator_suspended"
  | "creator_deleted"
  | "unknown_to_sokosauti"
  | "admin";
/** What asset.blocked tells SokoSauti. */
export type NoticeReason = "moderation" | "child_safety" | "creator_suspended";

type CopyRow = {
  asset_id: string;
  sokosauti_brand_user_id: string;
  creator_id: string | null;
  booking_id: string;
  deliverable_id: string;
  source_post_id: string | null;
  media_kind: MediaKind;
  files: PlannedFile[];
  status: CopyStatus;
  purged_reason: PurgeReason | null;
  created_at: string;
};
const COPY_COLUMNS =
  "asset_id,sokosauti_brand_user_id,creator_id,booking_id,deliverable_id,source_post_id,media_kind," +
  "files,status,purged_reason,created_at";

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  const m = e && typeof e === "object" ? (e as { message?: unknown }).message : null;
  return typeof m === "string" ? m : String(e);
}

/** A report hold refused a purge (purge_brand_ad_copy raises held_for_report, 55006). */
export class HeldForReport extends Error {
  constructor() {
    super("held_for_report");
    this.name = "HeldForReport";
  }
}

function isHeld(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "55006" || /held_for_report/.test(errorText(error));
}

// ---------------------------------------------------------------- the plan

/** FNV-1a, 32 bits, as hex: a short stable tag for one source file. */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Where a source file's copy lives: <brand>/<asset>/<role>-<n>-<tag>.<ext>. The tag follows the
 * source, so a new plan (the normaliser swapped the video) never reuses a stale copy's name.
 */
export function copyPath(
  brandUserId: string,
  assetId: string,
  role: CopyRole,
  index: number,
  source: string,
): string {
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(source)?.[1]?.toLowerCase() ?? "bin";
  return `${brandUserId}/${assetId}/${role}-${index}-${fnv(source)}.${ext}`;
}

type SourceFile = { role: CopyRole; index: number; source: string };

export function planFiles(
  brandUserId: string,
  assetId: string,
  files: SourceFile[],
): PlannedFile[] {
  return files.map((f) => ({
    role: f.role,
    index: f.index,
    path: copyPath(brandUserId, assetId, f.role, f.index, f.source),
    source: f.source,
  }));
}

const VIDEO_RE = /\.(mp4|mov|m4v|webm|3gp|mkv)$/i;

/** A creator-media path in the creator's own folder (the only files a copy is ever made from). */
function ownPath(creatorId: string, value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith(`${creatorId}/`) &&
    !value.includes("..") &&
    !value.includes("//") &&
    value.length <= 500
  );
}

/**
 * A booked post's files by role (post_bookings.files_by_role: cover, media, trailer, slides). A
 * trailer that is the media itself (normalised) is copied once, as the media.
 */
export function filesFromRoles(
  creatorId: string,
  byRole: unknown,
): { files: SourceFile[]; mediaKind: MediaKind } {
  const r = (byRole && typeof byRole === "object" ? byRole : {}) as Record<string, unknown>;
  const cover = ownPath(creatorId, r.cover) ? r.cover : null;
  const media = ownPath(creatorId, r.media) ? r.media : null;
  const trailer = ownPath(creatorId, r.trailer) && r.trailer !== media ? r.trailer : null;
  const slides = Array.isArray(r.slides)
    ? r.slides.filter((s): s is string => ownPath(creatorId, s)).slice(0, 10)
    : [];
  const files: SourceFile[] = [];
  if (cover) files.push({ role: "cover", index: 0, source: cover });
  if (media) files.push({ role: "media", index: 0, source: media });
  if (trailer) files.push({ role: "trailer", index: 0, source: trailer });
  slides.forEach((s, i) => files.push({ role: "slide", index: i, source: s }));
  return { files, mediaKind: media ? "video" : slides.length > 1 ? "carousel" : "image" };
}

/**
 * A delivery made before posts existed (no source_post_id): the creator-media paths SokoSauti read
 * from its media and thumbnail URLs, each in the creator's own folder. A video is the media and the
 * first picture the cover; without a video every picture is a slide.
 */
export function filesFromLegacy(
  creatorId: string,
  paths: string[],
): { files: SourceFile[]; mediaKind: MediaKind } {
  const own = Array.from(new Set(paths.filter((p) => ownPath(creatorId, p)))).slice(0, 10);
  const media = own.find((p) => VIDEO_RE.test(p)) ?? null;
  const images = own.filter((p) => !VIDEO_RE.test(p));
  const files: SourceFile[] = [];
  if (images[0]) files.push({ role: "cover", index: 0, source: images[0] });
  if (media) files.push({ role: "media", index: 0, source: media });
  else images.forEach((s, i) => files.push({ role: "slide", index: i, source: s }));
  return { files, mediaKind: media ? "video" : images.length > 1 ? "carousel" : "image" };
}

// ---------------------------------------------------------------- copying

/** Resolves to "timeout" when `ms` pass first; the promise itself is left to finish or fail. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), Math.max(0, ms));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

type CopyOutcome =
  | { state: "done" }
  | { state: "gone"; source: string }
  | { state: "unfinished"; error: string | null };

/**
 * Copies a plan's files from creator-media into brand-ads, one after the other, until `deadline`.
 * A copy that already exists counts as done (a retry, or the cron going on). Never throws.
 */
export async function copyPlan(
  admin: SupabaseClient,
  plan: PlannedFile[],
  deadline: number,
): Promise<CopyOutcome> {
  for (const file of plan) {
    const left = deadline - Date.now();
    if (left <= 0) return { state: "unfinished", error: null };
    let result: { error: { message?: string } | null } | "timeout";
    try {
      result = await within(
        admin.storage
          .from(SOURCE_BUCKET)
          .copy(file.source, file.path, { destinationBucket: BRAND_ADS_BUCKET }),
        left,
      );
    } catch (e) {
      result = { error: { message: errorText(e) } };
    }
    if (result === "timeout") return { state: "unfinished", error: null };
    const message = result.error ? String(result.error.message ?? "copy failed") : null;
    if (!message || /already exists|duplicate/i.test(message)) continue;
    if (/not.?found|does not exist|no such|404/i.test(message)) {
      return { state: "gone", source: file.source };
    }
    console.warn("[brand-ads] copy failed", file.path, message);
    return { state: "unfinished", error: message.slice(0, 300) };
  }
  return { state: "done" };
}

// ---------------------------------------------------------------- reading

async function readCopies(admin: SupabaseClient, ids: string[]): Promise<Map<string, CopyRow>> {
  const out = new Map<string, CopyRow>();
  const unique = Array.from(new Set(ids));
  for (let i = 0; i < unique.length; i += ID_BATCH) {
    const { data, error } = await admin
      .from("brand_ad_copies")
      .select(COPY_COLUMNS)
      .in("asset_id", unique.slice(i, i + ID_BATCH));
    if (error) throw error;
    for (const r of (data ?? []) as unknown as CopyRow[]) out.set(r.asset_id, r);
  }
  return out;
}

/** The live (not purged) copies of one post, one creator or one brand; [] before 0023. */
export async function liveCopies(
  admin: SupabaseClient,
  of: { postId: string } | { creatorId: string } | { brandUserId: string },
): Promise<Array<{ assetId: string; paths: string[] }>> {
  let q = admin.from("brand_ad_copies").select("asset_id,files").neq("status", "purged");
  q =
    "postId" in of
      ? q.eq("source_post_id", of.postId)
      : "creatorId" in of
        ? q.eq("creator_id", of.creatorId)
        : q.eq("sokosauti_brand_user_id", of.brandUserId);
  const { data, error } = await q.limit(1000);
  if (error) {
    if (isMissingSchema(error)) return [];
    throw error;
  }
  return ((data ?? []) as Array<{ asset_id: string; files: unknown }>).map((r) => ({
    assetId: r.asset_id,
    paths: (Array.isArray(r.files) ? (r.files as Array<{ path?: unknown }>) : [])
      .map((f) => f?.path)
      .filter((p): p is string => typeof p === "string"),
  }));
}

// ---------------------------------------------------------------- purging

/**
 * purge_brand_ad_copy: the copy's files are queued and the row kept as history. Answers the paths
 * (none for a copy already purged or unknown). Throws HeldForReport when a report hold refuses it.
 */
export async function purgeCopy(
  admin: SupabaseClient,
  assetId: string,
  reason: PurgeReason,
  opts: { notice?: NoticeReason; moderator?: boolean; reportId?: string | null } = {},
): Promise<string[]> {
  const { data, error } = await admin.rpc("purge_brand_ad_copy", {
    p_asset: assetId,
    p_reason: reason,
    p_notice: opts.notice ?? null,
    p_moderator: opts.moderator === true,
    p_report: opts.reportId ?? null,
  });
  if (error) {
    if (isHeld(error)) throw new HeldForReport();
    throw error;
  }
  return Array.isArray(data) ? (data as string[]) : [];
}

/**
 * Removes purged files from brand-ads at once; whatever fails stays queued for the cleanup worker.
 * Only queue rows already due are dropped: a copy purged while still copying has its rows queued an
 * hour on (0023 LATE_COPY), for a storage.copy that lands after the purge. Never throws.
 */
export async function removeNow(admin: SupabaseClient, paths: string[]): Promise<void> {
  if (!paths.length) return;
  try {
    const { error } = await admin.storage.from(BRAND_ADS_BUCKET).remove(paths);
    if (error) throw error;
    await admin
      .from("storage_cleanup_queue")
      .delete()
      .eq("bucket_id", BRAND_ADS_BUCKET)
      .in("path", paths)
      .lte("next_attempt_at", new Date().toISOString());
  } catch (e) {
    console.warn("[brand-ads] files left to the cleanup worker", paths.length, errorText(e));
  }
}

/**
 * brand.deleted: every copy of the brand is purged (brand_account_deleted) and its files removed.
 * A copy under a report hold is left for the moderator. Nothing to do before 0023. Throws on any
 * other failure, so SokoSauti hears 500 and sends the event again.
 */
export async function purgeBrandCopies(
  admin: SupabaseClient,
  brandUserId: string,
): Promise<{ purged: number; held: number }> {
  const copies = await liveCopies(admin, { brandUserId });
  let purged = 0;
  let held = 0;
  for (const c of copies) {
    try {
      await removeNow(admin, await purgeCopy(admin, c.assetId, "brand_account_deleted"));
      purged += 1;
    } catch (e) {
      if (!(e instanceof HeldForReport)) throw e;
      held += 1;
    }
  }
  return { purged, held };
}

/** No purge but a moderator's while a copy's files wait for their evidence copy. */
export const EVIDENCE_HOLD_DAYS = 90;

export async function holdForEvidence(admin: SupabaseClient, assetId: string): Promise<void> {
  const { error } = await admin
    .from("brand_ad_copies")
    .update({
      hold_until: new Date(Date.now() + EVIDENCE_HOLD_DAYS * 86_400_000).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("asset_id", assetId)
    .neq("status", "purged");
  if (error) throw error;
}

/**
 * The cleanup worker's in-use check for brand-ads: the queued paths a copy that is not purged still
 * lists (one call per batch). Empty before 0023 (no brand-ads row can be queued then). Throws on any
 * other failure, so the worker keeps its rows.
 */
export async function brandAdPathsInUse(
  admin: SupabaseClient,
  paths: string[],
): Promise<Set<string>> {
  if (!paths.length) return new Set();
  const { data, error } = await admin.rpc("brand_ad_paths_in_use", { p_names: paths });
  if (error) {
    if (isMissingSchema(error)) return new Set();
    throw error;
  }
  return new Set(Array.isArray(data) ? (data as string[]) : []);
}

// ---------------------------------------------------------------- telling SokoSauti

/**
 * The asset.blocked outbox: purged copies with a notice not yet sent, one message per reason and
 * report. `only` limits it to these copies (a moderator's action sends its own at once). A message
 * SokoSauti didn't take counts an attempt; after NOTICE_MAX_ATTEMPTS it is tried once an hour and
 * each failure is logged as an error (a long outage or a secret mismatch must not lose a
 * child-safety notice). Without the sync secret nothing is counted. Never throws.
 */
export async function sendBlockedNotices(
  admin: SupabaseClient,
  only?: string[],
): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  if (only && !only.length) return result;
  try {
    const slowSince = new Date(Date.now() - OUTBOX_SLOW_MS).toISOString();
    let q = admin
      .from("brand_ad_copies")
      .select("asset_id,notice_reason,notice_report_id,notice_attempts")
      .not("notice_reason", "is", null)
      .is("notice_sent_at", null)
      .or(`notice_attempts.lt.${NOTICE_MAX_ATTEMPTS},updated_at.lt.${slowSince}`);
    if (only) q = q.in("asset_id", only.slice(0, ID_BATCH));
    const { data, error } = await q.order("purged_at", { ascending: true }).limit(200);
    if (error) {
      if (isMissingSchema(error)) return result;
      throw error;
    }
    const rows = (data ?? []) as Array<{
      asset_id: string;
      notice_reason: NoticeReason;
      notice_report_id: string | null;
      notice_attempts: number;
    }>;
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = `${r.notice_reason}|${r.notice_report_id ?? ""}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    for (const group of groups.values()) {
      const first = group[0]!;
      const ids = group.map((r) => r.asset_id);
      const res = await callSokoSautiAds(
        "asset.blocked",
        {
          asset_ids: ids,
          reason: first.notice_reason,
          ...(first.notice_report_id ? { report_id: first.notice_report_id } : {}),
        },
        NOTICE_TIMEOUT_MS,
      );
      if (res.error === "not_configured") return result;
      const now = new Date().toISOString();
      if (res.status === 200 && res.json?.ok === true) {
        await admin
          .from("brand_ad_copies")
          .update({ notice_sent_at: now, updated_at: now })
          .in("asset_id", ids);
        result.sent += ids.length;
        continue;
      }
      const late = group.some((r) => (r.notice_attempts ?? 0) + 1 >= NOTICE_MAX_ATTEMPTS);
      (late ? console.error : console.warn)(
        late
          ? "[brand-ads] ALERT asset.blocked still not taken after every quick try (hourly now)"
          : "[brand-ads] asset.blocked not taken",
        first.notice_reason,
        ids.length,
        res.status,
        res.json?.error ?? res.error,
      );
      for (const r of group) {
        await admin
          .from("brand_ad_copies")
          .update({ notice_attempts: (r.notice_attempts ?? 0) + 1, updated_at: now })
          .eq("asset_id", r.asset_id);
      }
      result.failed += ids.length;
    }
  } catch (e) {
    console.error("[brand-ads] asset.blocked outbox failed", errorText(e));
  }
  return result;
}

// ---------------------------------------------------------------- the cron

export interface BrandAdUpkeepResult {
  noticesSent: number;
  noticesFailed: number;
  /** Copies SokoSauti no longer keeps (assets.known), purged. */
  unknown: number;
  /** Copies of an account deleted more than 30 days ago (O2), purged. */
  creatorDeleted: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Purges these copies (a hold leaves one for the moderator) and removes their files. */
async function purgeAll(
  admin: SupabaseClient,
  ids: string[],
  reason: PurgeReason,
): Promise<number> {
  let n = 0;
  for (const id of ids) {
    try {
      const paths = await purgeCopy(admin, id, reason);
      await removeNow(admin, paths);
      n += 1;
    } catch (e) {
      if (!(e instanceof HeldForReport)) console.warn("[brand-ads] purge failed", id, errorText(e));
    }
  }
  return n;
}

/** assets.known: copies at least an hour old that SokoSauti no longer keeps are purged. */
async function reconcileKnown(admin: SupabaseClient, now: number): Promise<number> {
  const cutoff = new Date(now - KNOWN_EVERY_MS).toISOString();
  const { data, error } = await admin
    .from("brand_ad_copies")
    .select("asset_id")
    .neq("status", "purged")
    .lt("created_at", cutoff)
    .or(`known_checked_at.is.null,known_checked_at.lt.${cutoff}`)
    .order("known_checked_at", { ascending: true, nullsFirst: true })
    .limit(500);
  if (error) {
    if (isMissingSchema(error)) return 0;
    throw error;
  }
  const asked = ((data ?? []) as Array<{ asset_id: string }>).map((r) => r.asset_id);
  if (!asked.length) return 0;
  const res = await callSokoSautiAds("assets.known", { asset_ids: asked }, NOTICE_TIMEOUT_MS);
  if (res.status !== 200 || res.json?.ok !== true || !Array.isArray(res.json.unknown)) return 0;
  const askedSet = new Set(asked);
  const unknown = (res.json.unknown as unknown[]).filter(
    (id): id is string => typeof id === "string" && UUID_RE.test(id) && askedSet.has(id),
  );
  const stamp = new Date(now).toISOString();
  for (let i = 0; i < asked.length; i += ID_BATCH) {
    await admin
      .from("brand_ad_copies")
      .update({ known_checked_at: stamp })
      .in("asset_id", asked.slice(i, i + ID_BATCH));
  }
  return purgeAll(admin, unknown, "unknown_to_sokosauti");
}

/** O2: a deleted account's copies go 30 days after the deletion at the latest. */
async function purgeDeletedCreators(admin: SupabaseClient, now: number): Promise<number> {
  const { data, error } = await admin
    .from("brand_ad_copies")
    .select("asset_id")
    .neq("status", "purged")
    .lt("creator_deleted_at", new Date(now - CREATOR_DELETED_KEEP_MS).toISOString())
    .limit(50);
  if (error) {
    if (isMissingSchema(error)) return 0;
    throw error;
  }
  return purgeAll(
    admin,
    ((data ?? []) as Array<{ asset_id: string }>).map((r) => r.asset_id),
    "creator_deleted",
  );
}

/**
 * The quick brand-ad steps of the 10-minute storage-cleanup pass (AD-SPEC 4.5): the asset.blocked
 * outbox, the hourly assets.known reconcile, the O2 backstop and the request-log prune. Each step
 * fails on its own (logged); nothing here throws.
 */
export async function runBrandAdUpkeep(
  admin: SupabaseClient,
  now: number = Date.now(),
): Promise<BrandAdUpkeepResult> {
  const result: BrandAdUpkeepResult = {
    noticesSent: 0,
    noticesFailed: 0,
    unknown: 0,
    creatorDeleted: 0,
  };
  const notices = await sendBlockedNotices(admin);
  result.noticesSent = notices.sent;
  result.noticesFailed = notices.failed;
  try {
    result.unknown = await reconcileKnown(admin, now);
  } catch (e) {
    console.error("[brand-ads] assets.known failed", errorText(e));
  }
  try {
    result.creatorDeleted = await purgeDeletedCreators(admin, now);
  } catch (e) {
    console.error("[brand-ads] deleted creators' copies not purged", errorText(e));
  }
  try {
    const { error } = await admin
      .from("sync_request_log")
      .delete()
      .lt("received_at", new Date(now - SYNC_LOG_KEEP_MS).toISOString());
    if (error && !isMissingSchema(error)) throw error;
  } catch (e) {
    console.error("[brand-ads] request log not pruned", errorText(e));
  }
  return result;
}

/** Records how a copy's plan went: ready, failed (a source is gone) or still copying. */
async function settle(
  admin: SupabaseClient,
  assetId: string,
  plan: PlannedFile[],
  outcome: CopyOutcome,
): Promise<CopyStatus | "absent"> {
  if (outcome.state === "done") {
    const { data, error } = await admin.rpc("finish_brand_ad_copy", {
      p_asset: assetId,
      p_files: plan,
    });
    if (error) throw error;
    return data as CopyStatus | "absent";
  }
  if (outcome.state === "gone") {
    const { data, error } = await admin.rpc("fail_brand_ad_copy", {
      p_asset: assetId,
      p_error: `files_gone: ${outcome.source}`.slice(0, 300),
    });
    if (error) throw error;
    return data as CopyStatus | "absent";
  }
  // Still copying: its turn moves to the back of the cron's line.
  await admin
    .from("brand_ad_copies")
    .update({ updated_at: new Date().toISOString(), last_error: outcome.error })
    .eq("asset_id", assetId)
    .eq("status", "copying");
  return "copying";
}

/**
 * Copies that are still copying go on (AD-SPEC 4.5 step 1), oldest turn first, within `budgetMs`.
 * One copying for more than two days is given up (failed); SokoSauti's next asset.save plans it
 * again. Never throws.
 */
export async function continueCopies(
  admin: SupabaseClient,
  budgetMs: number = CRON_COPY_BUDGET_MS,
): Promise<{ ready: number; copying: number; failed: number }> {
  const result = { ready: 0, copying: 0, failed: 0 };
  const deadline = Date.now() + budgetMs;
  try {
    const { data, error } = await admin
      .from("brand_ad_copies")
      .select(COPY_COLUMNS)
      .eq("status", "copying")
      .order("updated_at", { ascending: true })
      .limit(10);
    if (error) {
      if (isMissingSchema(error)) return result;
      throw error;
    }
    for (const row of (data ?? []) as unknown as CopyRow[]) {
      if (Date.now() >= deadline) break;
      if (Date.parse(row.created_at) < Date.now() - COPY_STALLED_MS) {
        await admin.rpc("fail_brand_ad_copy", { p_asset: row.asset_id, p_error: "stalled" });
        result.failed += 1;
        continue;
      }
      const plan = Array.isArray(row.files) ? row.files : [];
      const status = await settle(admin, row.asset_id, plan, await copyPlan(admin, plan, deadline));
      if (status === "ready") result.ready += 1;
      else if (status === "failed") result.failed += 1;
      else result.copying += 1;
    }
  } catch (e) {
    console.error("[brand-ads] copies not continued", errorText(e));
  }
  return result;
}

// ---------------------------------------------------------------- the route

const Uuid = z.string().uuid();

const Envelope = z.object({
  v: z.literal(1),
  route: z.literal(SOKOSAUTI_ADS_PATH),
  dir: z.literal("sokosauti>creators"),
});

const ACTIONS = {
  "asset.save": z.object({
    asset_id: Uuid,
    deliverable_id: Uuid,
    booking_id: Uuid,
    source_post_id: Uuid.nullish(),
    legacy_paths: z.array(z.string().min(1).max(500)).max(10).nullish(),
    creator_external_id: z.string().min(1).max(200).nullish(),
    brand_user_id: Uuid,
    kind: z.string().max(20).nullish(),
  }),
  "asset.delete": z.object({
    asset_id: Uuid,
    reason: z.enum(["brand_deleted", "refunded", "expired", "admin"]),
  }),
  "asset.preview": z.object({
    asset_ids: z.array(Uuid).max(60),
    poster_only: z.boolean().nullish(),
  }),
  "assets.status": z.object({ asset_ids: z.array(Uuid).max(200) }),
  "collab.changed": z.object({ creator_external_id: Uuid }),
} as const;

type Action = keyof typeof ACTIONS;
type Input<A extends Action> = z.infer<(typeof ACTIONS)[A]>;

/** What the route needs; the route file builds it after the signature is checked. */
export interface AdsDeps {
  admin: SupabaseClient;
  /** The suspended accounts among these; throws when it can't tell. */
  suspended(ids: string[]): Promise<Set<string>>;
  /** The Collabs reconcile for one creator (listBookingsForUser); resolves with bookings.list. */
  reconcile(creatorId: string): Promise<unknown>;
  /** asset.save's copy budget (SAVE_BUDGET_MS unless a test shortens it). */
  saveBudgetMs?: number;
}

function reply(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/**
 * A refusal. `child_safety` rides along with moderated when the removal was a child-safety one, so
 * SokoSauti can record it as such (its finish_ad_copy otherwise records moderation).
 */
function refuse(error: SaveRefusal, childSafety = false): Response {
  return reply({ ok: false, error, ...(childSafety ? { child_safety: true } : {}) }, 409);
}

function readyReply(mediaKind: MediaKind, files: PlannedFile[]): Response {
  return reply({
    ok: true,
    status: "ready",
    media_kind: mediaKind,
    files: files.map(({ role, index, path }) => ({ role, index, path })),
  });
}

/** Why a purged copy can't be made again, in asset.save's words. */
function purgedRefusal(reason: string | null | undefined): SaveRefusal {
  if (reason === "moderation" || reason === "child_safety") return "moderated";
  if (reason === "creator_suspended") return "creator_suspended";
  return "files_gone";
}

type Source =
  | { creatorId: string; postId: string | null; files: SourceFile[]; mediaKind: MediaKind }
  | { refusal: SaveRefusal; childSafety?: boolean }
  /** The creator's post, not bound to its booking yet: SokoSauti asks again. */
  | { pending: true };

type BookedSourceRow = {
  creator_id: string;
  booking_id: string;
  deliverable_id: string | null;
  brand_user_id: string | null;
  files_by_role: unknown;
  removed_reason: string | null;
  review_status: string | null;
};

async function bookedSourceRow(
  admin: SupabaseClient,
  postId: string,
): Promise<BookedSourceRow | null> {
  const { data, error } = await admin
    .from("post_bookings")
    .select(
      "post_id,creator_id,booking_id,deliverable_id,brand_user_id,files_by_role,removed_reason,review_status",
    )
    .eq("post_id", postId)
    .maybeSingle();
  if (error) throw error;
  return (data as BookedSourceRow | null) ?? null;
}

/**
 * The review states a brand can save a copy of (licence v2): a version it approved. A version it
 * sent back, one replaced or withdrawn, or one still in review is never copied.
 */
const SAVEABLE = new Set(["approved", "launched"]);

/** The Collabs reconcile's outcome: whether it ran to the end, and bookings.list's answer. */
type Asked = { done: boolean; answer: unknown };

/**
 * The Collabs reconcile for the post's creator (listBookingsForUser), within what is left of
 * asset.save's budget: it binds a delivered post with no post_bookings row yet (delivered by an
 * older build, or before 0021, and not bound by a Collabs visit) and brings a row's review status up
 * to SokoSauti's. `done` is true when it ran to the end.
 */
async function reconcileFor(deps: AdsDeps, creatorId: string, deadline: number): Promise<Asked> {
  try {
    const answer = await within(deps.reconcile(creatorId), deadline - Date.now());
    return answer === "timeout" ? { done: false, answer: null } : { done: true, answer };
  } catch (e) {
    console.warn("[brand-ads] asset.save reconcile failed", creatorId, errorText(e));
    return { done: false, answer: null };
  }
}

/**
 * Whether bookings.list lists the deliverable as approved (or launched) for this booking: the only
 * word on a legacy delivery's review, which has no post_bookings row here.
 */
function listedApproved(answer: unknown, input: Input<"asset.save">): boolean {
  const bookings =
    answer && typeof answer === "object" ? (answer as { bookings?: unknown }).bookings : null;
  if (!Array.isArray(bookings)) return false;
  const booking = bookings.find(
    (b): b is { delivered_posts?: unknown } =>
      !!b &&
      typeof b === "object" &&
      String((b as { id?: unknown }).id ?? "").toLowerCase() === input.booking_id.toLowerCase(),
  );
  const delivered = Array.isArray(booking?.delivered_posts) ? booking.delivered_posts : [];
  return delivered.some(
    (d: unknown) =>
      !!d &&
      typeof d === "object" &&
      String((d as { deliverable_id?: unknown }).deliverable_id ?? "").toLowerCase() ===
        input.deliverable_id.toLowerCase() &&
      SAVEABLE.has(String((d as { status?: unknown }).status)),
  );
}

/** A booked row that isn't the one SokoSauti names. */
function otherDelivery(row: BookedSourceRow, creatorId: string, input: Input<"asset.save">) {
  return (
    row.creator_id !== creatorId ||
    row.booking_id !== input.booking_id.toLowerCase() ||
    (!!row.deliverable_id && row.deliverable_id !== input.deliverable_id.toLowerCase()) ||
    (!!row.brand_user_id && row.brand_user_id.toLowerCase() !== input.brand_user_id.toLowerCase())
  );
}

/**
 * The files asset.save copies: the booked post's, or a legacy delivery's paths (also for a post
 * that is gone and was never bound, when SokoSauti sends them). Only a version the brand approved
 * (licence v2): SokoSauti's Save gate is the first check, this the second. A row still in review
 * here (the reconcile hadn't run since the brand approved) is reconciled before it is refused.
 */
async function sourceFor(
  deps: AdsDeps,
  input: Input<"asset.save">,
  deadline: number,
): Promise<Source> {
  const { admin } = deps;
  const creatorId = input.creator_external_id?.toLowerCase() ?? null;
  if (!creatorId) return { refusal: "not_a_booked_post" };
  let asked: Asked | null = null;
  const ask = async (): Promise<Asked> => (asked ??= await reconcileFor(deps, creatorId, deadline));
  if (input.source_post_id) {
    const postId = input.source_post_id.toLowerCase();
    let row = await bookedSourceRow(admin, postId);
    if (!row) {
      const { done } = await ask();
      row = await bookedSourceRow(admin, postId);
      if (!row) {
        const { data: post, error } = await admin
          .from("posts")
          .select("id,creator_id")
          .eq("id", postId)
          .maybeSingle();
        if (error) throw error;
        const mine = (post as { creator_id?: string } | null)?.creator_id === creatorId;
        // SokoSauti couldn't be asked just now: the post is there, so it is asked again later.
        if (mine && !done) return { pending: true };
        if (!input.legacy_paths?.length) return { refusal: "not_a_booked_post" };
      }
    }
    if (!row) return await legacySource(admin, creatorId, input, ask);
    if (otherDelivery(row, creatorId, input)) return { refusal: "not_a_booked_post" };
    if (row.removed_reason === "moderation" || row.removed_reason === "child_safety") {
      return { refusal: "moderated", childSafety: row.removed_reason === "child_safety" };
    }
    if (!SAVEABLE.has(String(row.review_status))) {
      // The brand's approval reaches this app only through the Collabs reconcile.
      const ran = asked !== null;
      const { done } = await ask();
      if (!ran) row = (await bookedSourceRow(admin, postId)) ?? row;
      if (otherDelivery(row, creatorId, input)) return { refusal: "not_a_booked_post" };
      if (!SAVEABLE.has(String(row.review_status))) {
        return done ? { refusal: "not_approved" } : { pending: true };
      }
    }
    const { files, mediaKind } = filesFromRoles(creatorId, row.files_by_role);
    if (!files.length) return { refusal: "files_gone" };
    return { creatorId, postId, files, mediaKind };
  }
  return await legacySource(admin, creatorId, input, ask);
}

/**
 * A legacy delivery's paths, each in the creator's own folder, for a creator who still exists, of a
 * deliverable bookings.list lists as approved for the booking ('copying' while SokoSauti can't be
 * asked).
 */
async function legacySource(
  admin: SupabaseClient,
  creatorId: string,
  input: Input<"asset.save">,
  ask: () => Promise<Asked>,
): Promise<Source> {
  const { files, mediaKind } = filesFromLegacy(creatorId, input.legacy_paths ?? []);
  if (!files.length) return { refusal: "not_a_booked_post" };
  const { data: profile, error } = await admin
    .from("profiles")
    .select("id")
    .eq("id", creatorId)
    .maybeSingle();
  if (error) throw error;
  if (!profile) return { refusal: "not_a_booked_post" };
  const { done, answer } = await ask();
  if (!done) return { pending: true };
  if (!listedApproved(answer, input)) return { refusal: "not_approved" };
  return { creatorId, postId: null, files, mediaKind };
}

async function assetSave(
  deps: AdsDeps,
  input: Input<"asset.save">,
  deadline: number,
): Promise<Response> {
  const { admin } = deps;
  const existing = (await readCopies(admin, [input.asset_id])).get(input.asset_id);
  if (existing) {
    if (
      existing.deliverable_id !== input.deliverable_id.toLowerCase() ||
      existing.sokosauti_brand_user_id !== input.brand_user_id
    ) {
      return refuse("not_a_booked_post");
    }
    // A ready copy answers as it is, even after the post or the account went (O2).
    if (existing.status === "ready") return readyReply(existing.media_kind, existing.files);
    if (existing.status === "purged") {
      return refuse(
        purgedRefusal(existing.purged_reason),
        existing.purged_reason === "child_safety",
      );
    }
  }
  const source = await sourceFor(deps, input, deadline);
  if ("pending" in source) return reply({ ok: true, status: "copying" });
  if ("refusal" in source) return refuse(source.refusal, source.childSafety);
  if ((await deps.suspended([source.creatorId])).has(source.creatorId)) {
    return refuse("creator_suspended");
  }

  const plan = planFiles(input.brand_user_id, input.asset_id, source.files);
  const { data, error } = await admin.rpc("start_brand_ad_copy", {
    p_asset: input.asset_id,
    p_brand: input.brand_user_id,
    p_creator: source.creatorId,
    p_booking: input.booking_id,
    p_deliverable: input.deliverable_id,
    p_post: source.postId,
    p_media_kind: source.mediaKind,
    p_files: plan,
    p_sources: Array.from(new Set(plan.map((f) => f.source))),
  });
  if (error) throw error;
  const started = (data ?? {}) as {
    status?: string;
    files?: PlannedFile[];
    media_kind?: MediaKind;
    reason?: string;
  };
  if (started.status === "ready") {
    return readyReply(started.media_kind ?? source.mediaKind, started.files ?? plan);
  }
  if (started.status === "purged") {
    return refuse(purgedRefusal(started.reason), started.reason === "child_safety");
  }
  if (started.status !== "copying") return refuse("not_a_booked_post");

  const status = await settle(admin, input.asset_id, plan, await copyPlan(admin, plan, deadline));
  if (status === "ready") return readyReply(source.mediaKind, plan);
  if (status === "failed" || status === "purged") return refuse("files_gone");
  return reply({ ok: true, status: "copying" });
}

async function assetDelete(admin: SupabaseClient, input: Input<"asset.delete">): Promise<Response> {
  const existing = (await readCopies(admin, [input.asset_id])).get(input.asset_id);
  if (!existing) return reply({ ok: true, status: "absent" });
  if (existing.status !== "purged") {
    let paths: string[];
    try {
      paths = await purgeCopy(admin, input.asset_id, input.reason);
    } catch (e) {
      if (e instanceof HeldForReport) return reply({ ok: false, error: "held_for_report" }, 409);
      throw e;
    }
    await removeNow(admin, paths);
  }
  return reply({ ok: true, status: "purged" });
}

/** The copy's poster: its cover, else (a photo or carousel) its first slide. */
function posterOf(row: CopyRow): PlannedFile | null {
  const files = Array.isArray(row.files) ? row.files : [];
  return (
    files.find((f) => f.role === "cover") ??
    (row.media_kind !== "video" ? files.find((f) => f.role === "slide" && f.index === 0) : null) ??
    null
  );
}

async function assetPreview(
  admin: SupabaseClient,
  input: Input<"asset.preview">,
): Promise<Response> {
  const rows = [...(await readCopies(admin, input.asset_ids)).values()].filter(
    (r) => r.status === "ready",
  );
  const posterOnly = input.poster_only === true;
  const wanted = new Set<string>();
  for (const r of rows) {
    const poster = posterOf(r);
    if (poster) wanted.add(poster.path);
    if (!posterOnly) for (const f of r.files ?? []) wanted.add(f.path);
  }
  const urls = new Map<string, string>();
  if (wanted.size) {
    const { data, error } = await admin.storage
      .from(BRAND_ADS_BUCKET)
      .createSignedUrls([...wanted], PREVIEW_URL_SECONDS);
    if (error) throw error;
    for (const s of data ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }
  const assets: Record<string, unknown> = {};
  for (const r of rows) {
    const poster = posterOf(r);
    assets[r.asset_id] = {
      poster: poster ? (urls.get(poster.path) ?? null) : null,
      files: posterOnly
        ? []
        : (r.files ?? []).flatMap((f) => {
            const url = urls.get(f.path);
            return url ? [{ role: f.role, index: f.index, url }] : [];
          }),
    };
  }
  return reply({ ok: true, assets });
}

async function assetsStatus(
  admin: SupabaseClient,
  input: Input<"assets.status">,
): Promise<Response> {
  const rows = await readCopies(admin, input.asset_ids);
  const status: Record<string, string> = {};
  for (const id of input.asset_ids) status[id] = rows.get(id)?.status ?? "absent";
  return reply({ ok: true, status });
}

async function collabChanged(deps: AdsDeps, input: Input<"collab.changed">): Promise<Response> {
  const creatorId = input.creator_external_id.toLowerCase();
  const { data, error } = await deps.admin
    .from("profiles")
    .select("id")
    .eq("id", creatorId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return reply({ ok: true, skipped: "unknown_creator" });
  try {
    if ((await within(deps.reconcile(creatorId), RECONCILE_TIMEOUT_MS)) === "timeout") {
      console.warn("[brand-ads] collab.changed reconcile still running", creatorId);
    }
  } catch (e) {
    console.warn("[brand-ads] collab.changed reconcile failed", creatorId, errorText(e));
  }
  return reply({ ok: true });
}

/**
 * POST /api/public/sokosauti/ads: one signed message from SokoSauti (see the top of this file).
 * `getDeps` runs only after the signature, the envelope and the action are checked.
 */
export async function handleSokoSautiAds(
  request: Request,
  getDeps: () => Promise<AdsDeps>,
): Promise<Response> {
  const started = Date.now();
  const rawBody = await request.text();
  let verified: boolean;
  try {
    verified = await verifySokoSautiRequest(request, rawBody);
  } catch (e) {
    console.error("[sokosauti-ads] request check unavailable", e);
    return reply({ ok: false, error: "unavailable" }, 503);
  }
  if (!verified) return reply({ ok: false, error: "unauthorized" }, 401);

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return reply({ ok: false, error: "invalid_json" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return reply({ ok: false, error: "invalid_body" }, 400);
  }
  const b = body as Record<string, unknown>;
  if (!Envelope.safeParse(b).success) return reply({ ok: false, error: "wrong_route" }, 400);
  const requestId = Uuid.safeParse(b.request_id);
  if (!requestId.success) return reply({ ok: false, error: "invalid_request_id" }, 400);
  const action = String(b.action ?? "");
  if (!Object.hasOwn(ACTIONS, action)) return reply({ ok: false, error: "unknown_action" }, 400);
  const parsed = ACTIONS[action as Action].safeParse(b);
  if (!parsed.success) return reply({ ok: false, error: "invalid_payload" }, 400);

  const deps = await getDeps();
  const deadline = started + (deps.saveBudgetMs ?? SAVE_BUDGET_MS);
  // One-time request ids, written before the action runs (a retry sends a new one).
  const { error: logError } = await deps.admin
    .from("sync_request_log")
    .insert({ request_id: requestId.data.toLowerCase(), route: SOKOSAUTI_ADS_PATH });
  if (logError) {
    if (logError.code === "23505") return reply({ ok: false, error: "replayed" }, 409);
    // 0023 not applied: SokoSauti treats 404 as "not published yet" and waits.
    if (isMissingSchema(logError)) return reply({ ok: false, error: "not_ready" }, 404);
    console.error("[brand-ads] request not logged", logError.message);
    return reply({ ok: false, error: "server_error" }, 500);
  }

  try {
    switch (action as Action) {
      case "asset.save":
        return await assetSave(deps, parsed.data as Input<"asset.save">, deadline);
      case "asset.delete":
        return await assetDelete(deps.admin, parsed.data as Input<"asset.delete">);
      case "asset.preview":
        return await assetPreview(deps.admin, parsed.data as Input<"asset.preview">);
      case "assets.status":
        return await assetsStatus(deps.admin, parsed.data as Input<"assets.status">);
      case "collab.changed":
        return await collabChanged(deps, parsed.data as Input<"collab.changed">);
    }
  } catch (e) {
    if (isMissingSchema(e)) return reply({ ok: false, error: "not_ready" }, 404);
    console.error(`[brand-ads] ${action} failed`, errorText(e));
    return reply({ ok: false, error: "server_error" }, 500);
  }
  return reply({ ok: false, error: "unknown_action" }, 400);
}
