// In-app reports and their review. Server-only; every function takes the service-role client.
//
// submit: a signed-in user reports an item they can see. The row keeps a copy of the item and of
// the reported account's identity (`snapshot`), the item's public file paths (`evidence_paths`),
// and private copies of those files in the safety-evidence bucket (`evidence_copies`, migration
// 0018), which the reported user cannot reach. A report of the same item and reason that is still
// open is added to instead: the item as it is now joins `snapshot.updates`, a chat's new messages
// join `snapshot.messages`, the note joins `snapshot.notes`, and new files are copied. The first
// copy is never replaced.
//
// review: accounts with the admin or moderator role list reports and act on them at
// /admin/reports, through actOnReport. Each action holds the report's lease (migration 0019), so
// two actions never run on one report at once (a Dismiss can't delete the copies a running
// suspension relies on); a reporter adding to an open report holds it too. The lease is short and
// renewed as the work goes, so an action cut off midway frees the report within minutes, and one
// that lost its lease stops before its next destructive step. Before any public file
// is taken down it is copied into evidence; a file whose copy fails, or that is over the per-run
// limit, stays where it is and is kept in `pending_files` (saved before any row is deleted), and
// the action says so, so the moderator's repeat reaches it. Files are taken down only from the
// reported account's own folders.
// - remove: deletes the reported post, comment, message or story (or clears a reported profile's
//   photos and bio and hides its SokoSauti listing) with the item's current and reported files;
// - suspend: records the suspension first (the 0018 triggers and storage policies then refuse the
//   account's new posts, stories, comments, messages, profile edits and uploads, and 0019 its
//   deletes), bans sign-in, ends sessions, hides it in the SokoSauti directory (bookings, rates
//   and payout records stay; its bookings can't be funded) and stops its Premium billing, then
//   copies the account's files into evidence, clears the profile, deletes its posts, stories and
//   comments, takes the reported files down and queues the rest. Every step is safe to repeat;
//   "Repeat suspension steps" on the review page runs them again;
// - report_to_authorities: records the reference the authority gave;
// - escalate: makes an open report a child-safety report;
// - dismiss: deletes an open report's private copies and its copy of the item, then closes it;
//   refused once a takedown started (takedown_started_at), whose copies may be the only ones left.
// record_report_action (0018) writes each action atomically and keeps the history; a dismissed
// report takes no more actions.

import type { SupabaseClient } from "@supabase/supabase-js";
import { UserFacingError } from "@/lib/userFacingError";
import { LOCATION_ENABLED } from "@/components/create/flags";
import type { HiddenReason } from "@/lib/directory.server";
import {
  EVIDENCE_LINK_SECONDS,
  REPORT_TARGET_LABEL,
  SAFETY_EMAIL,
  type ReportReason,
  type ReportTarget,
} from "@/lib/reports";

/** Reports one account may send in an hour (content_reports_rate_limit in 0018 enforces it). */
export const REPORTS_PER_HOUR = 10;
/** Messages copied from a reported chat, newest first, per report or repeat report. */
export const CONVERSATION_SNAPSHOT_MESSAGES = 50;
/** Most chat messages one report keeps across repeat reports. */
export const CONVERSATION_KEPT_MESSAGES = 300;
/** Most earlier states of the item one report keeps. */
export const KEPT_UPDATES = 10;
/** Most group-chat members whose identity a report keeps. */
export const KEPT_MEMBER_IDENTITIES = 20;
/** Most notes one report keeps from repeat reports, and repeats it takes from its reporter an hour. */
export const KEPT_NOTES = 20;
export const REPEATS_PER_HOUR = 3;
/** Long enough to be permanent: Supabase Auth has no "forever". */
export const SUSPENSION_BAN = "876000h";
/** Public bucket of the app's media, and the private bucket of report evidence. */
export const PUBLIC_BUCKET = "creator-media";
export const EVIDENCE_BUCKET = "safety-evidence";
/** Most new evidence copies one action makes; the rest stay public in `pending_files`. */
export const ACCOUNT_EVIDENCE_LIMIT = 1000;
/** account_storage_paths is read in pages (PostgREST returns at most 1,000 rows), up to this many. */
export const ACCOUNT_LIST_PAGE = 1000;
export const ACCOUNT_LIST_MAX = 20_000;
/** Largest external image (a brand logo) copied into evidence. */
export const MAX_EXTERNAL_EVIDENCE_BYTES = 25 * 1024 * 1024;
/** How long a moderator's evidence link works. */
export const EVIDENCE_URL_SECONDS = EVIDENCE_LINK_SECONDS;
/** How long an action may hold a report's lease (0019) between renewals. */
/** Short, and renewed while the work runs (every COPIES_PER_RENEWAL copies and before each
 * destructive step), so an abandoned lease frees the report within minutes. */
export const LEASE_SECONDS = { suspend: 180, remove: 120, other: 60, repeat: 60 } as const;

/** A refusal the reporter or moderator should read as given (it crosses to the browser as written). */
export class ReportError extends UserFacingError {
  constructor(message: string) {
    super(message, "refused");
    this.name = "ReportError";
  }
}

type Row = Record<string, unknown>;

export interface ResolvedTarget {
  ownerId: string | null;
  snapshot: Row;
  /** Paths in the public bucket. */
  evidencePaths: string[];
  /** Files hosted elsewhere (a brand's SokoSauti logo), copied by URL. */
  externalUrls: string[];
}

const STORAGE_URL = /\/storage\/v1\/object\/(?:public|sign)\/creator-media\/([^?#]+)/;
/** A normalised trailer, which may sit in the folder of the helper who made it. */
export const NORM_TRAILER = /^[0-9a-f-]{36}\/[0-9]+-norm\.mp4$/;

/** The creator-media path of a stored value: a bare path, or a public or signed URL to it. */
export function storagePath(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const m = STORAGE_URL.exec(value);
  if (m) {
    try {
      return decodeURIComponent(m[1]!);
    } catch {
      return m[1]!;
    }
  }
  if (/^[a-z]+:/i.test(value)) return null;
  return value.replace(/^\/+/, "");
}

/** An http(s) URL outside the app's bucket, or null. */
function externalUrl(value: unknown): string | null {
  if (typeof value !== "string" || storagePath(value)) return null;
  return /^https?:\/\//i.test(value) ? value : null;
}

function paths(values: unknown[]): string[] {
  return Array.from(new Set(values.map(storagePath).filter((p): p is string => !!p)));
}

function urls(values: unknown[]): string[] {
  return Array.from(new Set(values.map(externalUrl).filter((u): u is string => !!u)));
}

/**
 * External files are fetched only from hosts the app itself uses (SokoSauti, Supabase storage,
 * Google profile photos), over https, and every redirect is checked the same way: a reported user
 * cannot make the server call a host of their choosing.
 */
export function externalEvidenceAllowed(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
    const h = u.hostname.toLowerCase();
    return (
      h === "sokosauti.com" ||
      h.endsWith(".sokosauti.com") ||
      h.endsWith(".supabase.co") ||
      h.endsWith(".googleusercontent.com")
    );
  } catch {
    return false;
  }
}

async function isParticipant(admin: SupabaseClient, conversationId: string, userId: string) {
  const { data, error } = await admin
    .from("conversation_participants")
    .select("user_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

/**
 * Who an account is, kept with a report so it survives the account's deletion: handle, name,
 * join date and sign-in email.
 */
async function identity(admin: SupabaseClient, userId: string): Promise<Row> {
  const [{ data: profile }, user] = await Promise.all([
    admin.from("profiles").select("handle,display_name,created_at").eq("id", userId).maybeSingle(),
    admin.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
  ]);
  const p = (profile ?? {}) as Row;
  const u = (user as { data?: { user?: { email?: string | null; created_at?: string } | null } })
    .data?.user;
  return {
    id: userId,
    handle: p.handle ?? null,
    display_name: p.display_name ?? null,
    joined_at: (p.created_at as string | undefined) ?? u?.created_at ?? null,
    email: u?.email ?? null,
  };
}

/**
 * Finds the reported item and what to keep of it. Refuses an item that is gone, a chat or message
 * the reporter is not part of, and the reporter's own item. A chat's copy leaves the reporter out:
 * their messages are marked "reporter", and they are not among the members.
 */
export async function resolveReportTarget(
  admin: SupabaseClient,
  reporterId: string,
  type: ReportTarget,
  id: string | null,
): Promise<ResolvedTarget> {
  if (type === "other") return { ownerId: null, snapshot: {}, evidencePaths: [], externalUrls: [] };
  if (!id) throw new ReportError("Choose what you are reporting.");
  const gone = new ReportError(`This ${REPORT_TARGET_LABEL[type]} is no longer available.`);

  let resolved: ResolvedTarget;
  switch (type) {
    case "post": {
      // location only once migration 0020 is applied (LOCATION_ENABLED). A column list built at
      // runtime can't be typed by supabase-js's select parser, so the row type is named.
      const { data, error } = await admin
        .from("posts")
        .select<string, Row>(
          `id,creator_id,type,title,caption,${LOCATION_ENABLED ? "location," : ""}cover_url,media_url,trailer_url,slides,created_at`,
        )
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw gone;
      const p = data as Row;
      const files = [p.cover_url, p.media_url, p.trailer_url, ...((p.slides as unknown[]) ?? [])];
      resolved = {
        ownerId: (p.creator_id as string) ?? null,
        snapshot: p,
        evidencePaths: paths(files),
        externalUrls: urls(files),
      };
      break;
    }
    case "comment": {
      const { data, error } = await admin
        .from("comments")
        .select("id,post_id,user_id,body,parent_id,created_at")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw gone;
      const c = data as Row;
      resolved = {
        ownerId: (c.user_id as string) ?? null,
        snapshot: c,
        evidencePaths: [],
        externalUrls: [],
      };
      break;
    }
    case "profile": {
      const { data, error } = await admin
        .from("profiles")
        .select("id,handle,display_name,bio,avatar_url,cover_url")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw gone;
      const p = data as Row;
      resolved = {
        ownerId: p.id as string,
        snapshot: p,
        evidencePaths: paths([p.avatar_url, p.cover_url]),
        externalUrls: urls([p.avatar_url, p.cover_url]),
      };
      break;
    }
    case "story": {
      const { data, error } = await admin
        .from("stories")
        .select("id,user_id,media_url,media_type,caption,created_at,expires_at")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw gone;
      const s = data as Row;
      resolved = {
        ownerId: (s.user_id as string) ?? null,
        snapshot: s,
        evidencePaths: paths([s.media_url]),
        externalUrls: urls([s.media_url]),
      };
      break;
    }
    case "message": {
      const { data, error } = await admin
        .from("messages")
        .select("id,conversation_id,sender_id,body,created_at")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw gone;
      const m = data as Row;
      if (!(await isParticipant(admin, m.conversation_id as string, reporterId))) {
        throw new ReportError("You can only report messages in your own chats.");
      }
      resolved = {
        ownerId: (m.sender_id as string) ?? null,
        snapshot: m,
        evidencePaths: [],
        externalUrls: [],
      };
      break;
    }
    case "conversation": {
      if (!(await isParticipant(admin, id, reporterId))) {
        throw new ReportError("You can only report your own chats.");
      }
      const [conv, members, messages] = await Promise.all([
        admin
          .from("conversations")
          .select("id,is_group,title,created_by,created_at")
          .eq("id", id)
          .maybeSingle(),
        admin.from("conversation_participants").select("user_id").eq("conversation_id", id),
        admin
          .from("messages")
          .select("id,sender_id,body,created_at")
          .eq("conversation_id", id)
          .order("created_at", { ascending: false })
          .limit(CONVERSATION_SNAPSHOT_MESSAGES),
      ]);
      if (conv.error) throw conv.error;
      if (members.error) throw members.error;
      if (messages.error) throw messages.error;
      if (!conv.data) throw gone;
      const others = ((members.data ?? []) as Row[])
        .map((r) => r.user_id as string)
        .filter((m) => m !== reporterId);
      const c = conv.data as Row;
      const { data: people } = others.length
        ? await admin.from("profiles").select("id,handle,display_name").in("id", others)
        : { data: [] as Row[] };
      const isGroup = !!c.is_group || others.length !== 1;
      resolved = {
        // A one-to-one chat is about the other person. In a group the moderator picks the sender,
        // so every member's identity is kept.
        ownerId: isGroup ? null : others[0]!,
        snapshot: {
          conversation: c,
          participants: others,
          people: people ?? [],
          messages: ((messages.data ?? []) as Row[]).map((m) =>
            m.sender_id === reporterId ? { ...m, sender_id: "reporter" } : m,
          ),
          ...(isGroup
            ? {
                identities: await Promise.all(
                  others.slice(0, KEPT_MEMBER_IDENTITIES).map((m) => identity(admin, m)),
                ),
              }
            : {}),
        },
        evidencePaths: [],
        externalUrls: [],
      };
      break;
    }
    default:
      throw new ReportError("Choose what you are reporting.");
  }

  if (resolved.ownerId === reporterId && type !== "conversation") {
    throw new ReportError(`You can't report your own ${REPORT_TARGET_LABEL[type]}.`);
  }
  if (resolved.ownerId) {
    resolved.snapshot = { ...resolved.snapshot, owner: await identity(admin, resolved.ownerId) };
  }
  return resolved;
}

function baseName(path: string): string {
  const name = path.split("/").pop() || "file";
  return name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
}

/** FNV-1a, 32 bits, as hex: a short stable name for one source file. */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Where a source file's private copy lives: one copy per report and source. */
export function evidenceDest(reportId: string, source: string): string {
  let name = source;
  try {
    if (/^https?:\/\//i.test(source)) name = new URL(source).pathname;
  } catch {
    /* keep the raw value */
  }
  return `reports/${reportId}/${fnv(source)}-${baseName(name)}`;
}

/**
 * Fetches an allowed external file, following up to three redirects by hand (the Workers runtime
 * refuses `redirect: "error"`), each to an allowed host.
 */
async function fetchExternal(url: string): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    if (!externalEvidenceAllowed(current)) throw new Error("host not allowed");
    const res = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
    if (res.status < 300 || res.status >= 400) return res;
    const next = res.headers.get("location");
    await res.body?.cancel().catch(() => {});
    if (!next) throw new Error(`HTTP ${res.status} without a location`);
    current = new URL(next, current).href;
  }
  throw new Error("too many redirects");
}

async function readCapped(res: Response, max: number): Promise<ArrayBuffer> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > max) throw new Error("too large");
  if (!res.body) return new ArrayBuffer(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new Error("too large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}

export interface CopyResult {
  /** Every private copy the report now has (earlier ones included). */
  copies: string[];
  /** Sources that have a private copy. */
  copied: Set<string>;
  /** Sources that could not be copied this time (worth trying again). */
  failed: string[];
  /** Sources not tried because `maxNew` copies were made. */
  skipped: string[];
  /** Storage paths no longer there: nothing left to copy or take down. */
  gone: string[];
  /** External files that can never be copied (a host that isn't allowed, or a 4xx answer). */
  refused: string[];
}

/** How many copies an action makes between renewals of its lease. */
const COPIES_PER_RENEWAL = 25;

/**
 * Copies files into the private evidence bucket, skipping sources the report already has a copy
 * of, and making at most `maxNew` new copies; `keepAlive` (the lease's renewal) runs every
 * COPIES_PER_RENEWAL copies and may throw to stop. Otherwise never throws: a report is kept even
 * when a copy fails, and the caller records the failures. `sources.bucket` is where the paths are
 * (creator-media unless named: a brand's ad copy is in brand-ads), copied in-bucket either way.
 */
export async function copyEvidence(
  admin: SupabaseClient,
  reportId: string,
  have: string[],
  sources: { paths: string[]; urls?: string[]; bucket?: string },
  maxNew = Number.POSITIVE_INFINITY,
  keepAlive?: () => Promise<void>,
): Promise<CopyResult> {
  const copies = new Set(have);
  const copied = new Set<string>();
  const failed: string[] = [];
  const skipped: string[] = [];
  const gone: string[] = [];
  const refused: string[] = [];
  let tried = 0;
  const tick = async () => {
    tried++;
    if (keepAlive && tried % COPIES_PER_RENEWAL === 0) await keepAlive();
  };
  const from = sources.bucket ?? PUBLIC_BUCKET;
  for (const path of sources.paths) {
    // Another bucket's file never shares a copy with a creator-media path of the same name.
    const dest = evidenceDest(reportId, from === PUBLIC_BUCKET ? path : `${from}:${path}`);
    if (copies.has(dest)) {
      copied.add(path);
      continue;
    }
    if (tried >= maxNew) {
      skipped.push(path);
      continue;
    }
    await tick();
    try {
      const { error } = await admin.storage
        .from(from)
        .copy(path, dest, { destinationBucket: EVIDENCE_BUCKET });
      if (error && !/already exists|duplicate/i.test(String(error.message))) throw error;
      copies.add(dest);
      copied.add(path);
    } catch (e) {
      if (/not.?found|does not exist|no such|404/i.test(String((e as Error)?.message ?? e))) {
        gone.push(path);
        continue;
      }
      console.warn("[reports] evidence copy failed", reportId, path, String(e));
      failed.push(path);
    }
  }
  for (const url of sources.urls ?? []) {
    const dest = evidenceDest(reportId, url);
    if (copies.has(dest)) {
      copied.add(url);
      continue;
    }
    if (tried >= maxNew) {
      skipped.push(url);
      continue;
    }
    await tick();
    if (!externalEvidenceAllowed(url)) {
      refused.push(url);
      continue;
    }
    // One external file can take up to a minute (four 15 s hops): renew before each.
    if (keepAlive) await keepAlive();
    try {
      const res = await fetchExternal(url);
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        await res.body?.cancel().catch(() => {});
        refused.push(url);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await readCapped(res, MAX_EXTERNAL_EVIDENCE_BYTES);
      const { error } = await admin.storage.from(EVIDENCE_BUCKET).upload(dest, body, {
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
        upsert: true,
      });
      if (error) throw error;
      copies.add(dest);
      copied.add(url);
    } catch (e) {
      // A redirect to a host that isn't allowed, a file over the cap, a redirect loop or a
      // redirect with no target never changes on a retry.
      if (
        /host not allowed|too large|too many redirects|without a location/.test(
          String((e as Error)?.message ?? e),
        )
      ) {
        refused.push(url);
        continue;
      }
      console.warn("[reports] external evidence copy failed", reportId, url, String(e));
      failed.push(url);
    }
  }
  return { copies: Array.from(copies), copied, failed, skipped, gone, refused };
}

/** True when a post still shows the file. */
async function fileInUse(admin: SupabaseClient, path: string): Promise<boolean> {
  const p = `"${path.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const { data, error } = await admin
    .from("posts")
    .select("id")
    .or(`cover_url.eq.${p},media_url.eq.${p},trailer_url.eq.${p},slides.cs.{${p}}`)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * The files a moderator may take down for an account: those in its own folders, and normalised
 * trailers its item pointed at (they sit in a helper's folder). A path an item merely points at
 * in someone else's folder is never touched.
 */
function takedownAllowed(owner: string | null, path: string, itemFiles: Set<string>): boolean {
  if (!owner) return false;
  if (path.startsWith(`${owner}/`) || path.startsWith(`avatars/${owner}/`)) return true;
  return NORM_TRAILER.test(path) && itemFiles.has(path);
}

/**
 * Takes files out of the public bucket now, except files a remaining post still shows. A file that
 * cannot be removed now is queued for the storage cleanup worker. Returns how many were removed.
 */
export async function takeDownPublicFiles(admin: SupabaseClient, files: string[]): Promise<number> {
  const free: string[] = [];
  for (const path of files) {
    try {
      if (!(await fileInUse(admin, path))) free.push(path);
    } catch {
      free.push(path);
    }
  }
  if (free.length === 0) return 0;
  const { error } = await admin.storage.from(PUBLIC_BUCKET).remove(free);
  if (!error) return free.length;
  console.warn("[reports] public file removal failed, queuing", String(error.message ?? error));
  await queueFiles(admin, free);
  return 0;
}

async function queueFiles(admin: SupabaseClient, files: string[]) {
  if (files.length === 0) return;
  const { error } = await admin.from("storage_cleanup_queue").upsert(
    files.map((path) => ({ bucket_id: PUBLIC_BUCKET, path })),
    { onConflict: "bucket_id,path", ignoreDuplicates: true },
  );
  if (error) throw error;
}

async function saveCopies(admin: SupabaseClient, reportId: string, copies: string[]) {
  const { error } = await admin
    .from("content_reports")
    .update({ evidence_copies: copies })
    .eq("id", reportId);
  if (error) throw error;
}

export interface ReportInput {
  target_type: ReportTarget;
  target_id: string | null;
  reason: ReportReason;
  details: string | null;
}

export type SubmitResult =
  | { id: string; duplicate: false; target: ResolvedTarget }
  | {
      id: string;
      duplicate: true;
      noteAdded: boolean;
      /** A new note not added: the reporter has used REPEATS_PER_HOUR repeats this hour. */
      noteDropped?: boolean;
    };

/** What a reporter reads when a moderator is acting on their report right now. */
export const REPORT_BUSY_FOR_REPORTER = `We're reviewing this report right now. Please send your note again in a few minutes, or email ${SAFETY_EMAIL}.`;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function rateLimited(): ReportError {
  return new ReportError(
    `You've sent a lot of reports in the last hour. Please try again later, or email ${SAFETY_EMAIL}.`,
  );
}

type OpenReport = {
  id: string;
  snapshot: Row | null;
  evidence_paths: string[] | null;
  evidence_copies: string[] | null;
};

async function findOpenReport(
  admin: SupabaseClient,
  reporterId: string,
  input: ReportInput,
): Promise<OpenReport | null> {
  if (input.target_type === "other" || !input.target_id) return null;
  const { data, error } = await admin
    .from("content_reports")
    .select("id,snapshot,evidence_paths,evidence_copies")
    .eq("reporter_id", reporterId)
    .eq("target_type", input.target_type)
    .eq("target_id", input.target_id)
    .eq("reason", input.reason)
    .eq("status", "open")
    .maybeSingle();
  if (error) throw error;
  return (data as OpenReport | null) ?? null;
}

/**
 * Checks, rate-limits and stores a report. A report of an item the same person already reported
 * for the same reason, and that is still open, is added to that report instead (it adds no row,
 * so the hourly limit doesn't apply; REPEATS_PER_HOUR does). Copying a new report's files is the
 * caller's next step (storeReportEvidence), after the safety inbox is told.
 */
export async function submitReport(
  admin: SupabaseClient,
  reporterId: string,
  input: ReportInput,
  now: Date = new Date(),
): Promise<SubmitResult> {
  const details = input.details?.trim() || null;
  const open = await findOpenReport(admin, reporterId, input);
  if (open) {
    const added = await addToOpenReport(admin, reporterId, input, open, details, now);
    if (added) return added;
  }

  const hourAgo = new Date(now.getTime() - 60 * 60_000).toISOString();
  const { count, error: countError } = await admin
    .from("content_reports")
    .select("id", { count: "exact", head: true })
    .eq("reporter_id", reporterId)
    .gte("created_at", hourAgo);
  if (countError) throw countError;
  if ((count ?? 0) >= REPORTS_PER_HOUR) throw rateLimited();

  const target = await resolveReportTarget(admin, reporterId, input.target_type, input.target_id);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await admin
      .from("content_reports")
      .insert({
        reporter_id: reporterId,
        target_type: input.target_type,
        target_id: input.target_type === "other" ? null : input.target_id,
        target_owner_id: target.ownerId,
        reason: input.reason,
        details,
        snapshot: target.snapshot,
        evidence_paths: target.evidencePaths,
      })
      .select("id")
      .single();
    if (!error) return { id: (data as Row).id as string, duplicate: false, target };
    const e = error as { code?: string; message?: string };
    if (e.message?.includes("report_rate_limited")) throw rateLimited();
    if (e.code !== "23505") throw error;
    // A parallel request opened the same report a moment ago: add to it. If it was closed in the
    // meantime, insert again.
    const raced = await findOpenReport(admin, reporterId, input);
    if (raced) {
      const added = await addToOpenReport(admin, reporterId, input, raced, details, now, target);
      if (added) return added;
    }
  }
  throw new ReportError("Couldn't send your report. Please try again.");
}

/**
 * Copies a new report's files into private evidence and merges them into the report
 * (append_report_evidence, 0019: atomic, so a moderator acting on the report meanwhile keeps their
 * copies; waits out an action's lease; on a report dismissed meanwhile the copies are deleted).
 */
export async function storeReportEvidence(
  admin: SupabaseClient,
  reportId: string,
  target: ResolvedTarget,
): Promise<void> {
  if (!target.evidencePaths.length && !target.externalUrls.length) return;
  const { copies, failed, gone, refused } = await copyEvidence(admin, reportId, [], {
    paths: target.evidencePaths,
    urls: target.externalUrls,
  });
  const notCopied = [...failed, ...gone, ...refused];
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, error } = await admin.rpc("append_report_evidence", {
      _report_id: reportId,
      _copies: copies,
      _not_copied: notCopied,
    });
    if (error) {
      console.error("[reports] evidence copies not recorded", reportId, error.message);
      return;
    }
    if (data === "ok") return;
    if (data === "dismissed") {
      if (copies.length) await admin.storage.from(EVIDENCE_BUCKET).remove(copies);
      return;
    }
    await wait(1000 * (attempt + 1));
  }
  console.error("[reports] evidence copies not recorded: the report stayed busy", reportId);
}

/** Members of a reported chat as kept: ids, profiles and identities, merged by id. */
function mergeChatMembers(into: Row, from: Row) {
  const ids = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
  const byId = (a: unknown, b: unknown, cap = Number.POSITIVE_INFINITY) => {
    const out = new Map<string, Row>();
    for (const r of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])] as Row[]) {
      if (typeof r?.id === "string" && !out.has(r.id)) out.set(r.id, r);
    }
    return Array.from(out.values()).slice(0, cap);
  };
  if (!Array.isArray(from.participants)) return;
  into.participants = Array.from(new Set([...ids(into.participants), ...ids(from.participants)]));
  into.people = byId(into.people, from.people);
  if (Array.isArray(into.identities) || Array.isArray(from.identities)) {
    into.identities = byId(into.identities, from.identities, KEPT_MEMBER_IDENTITIES);
  }
}

/**
 * Adds a repeat report to the open one, under its lease. Returns null when that report is no
 * longer open (the caller files a new one). A reporter gets REPEATS_PER_HOUR repeats an hour; past
 * that the report stands as it is and a new note is reported as dropped. While a moderator holds
 * the lease it waits a moment once; a new note then refuses with REPORT_BUSY_FOR_REPORTER, so the
 * reporter knows to send it again.
 */
async function addToOpenReport(
  admin: SupabaseClient,
  reporterId: string,
  input: ReportInput,
  open: OpenReport,
  details: string | null,
  now: Date,
  known?: ResolvedTarget,
): Promise<SubmitResult | null> {
  const unchanged: SubmitResult = { id: open.id, duplicate: true, noteAdded: false };
  const prior = (open.snapshot ?? {}) as Row;
  const newNote =
    !!details &&
    !((prior.notes as Array<{ text?: string }> | undefined) ?? []).some((n) => n.text === details);
  const hourAgo = now.getTime() - 60 * 60_000;
  const recent = new Set(
    [...((prior.updates as Row[] | undefined) ?? []), ...((prior.notes as Row[] | undefined) ?? [])]
      .map((e) => String(e.at))
      .filter((at) => Date.parse(at) >= hourAgo),
  );
  if (recent.size >= REPEATS_PER_HOUR) return { ...unchanged, noteDropped: newNote };
  for (let attempt = 0; ; attempt++) {
    try {
      return await withLease(admin, open.id, LEASE_SECONDS.repeat, (renew) =>
        addUnderLease(admin, reporterId, input, open.id, details, now, renew, known),
      );
    } catch (e) {
      if (e instanceof ReportError && e.message === ACTION_ERRORS.lease_lost) {
        // A moderator's action took the report over midway (a dismissal sweeps the copies made
        // here, in withLease or in the Dismiss itself). A closed report gets a new one; otherwise
        // the reporter is asked to send the note again.
        const { data: after } = await admin
          .from("content_reports")
          .select("status")
          .eq("id", open.id)
          .maybeSingle();
        if (after && (after as Row).status !== "open") return null;
        if (newNote) throw new ReportError(REPORT_BUSY_FOR_REPORTER);
        return unchanged;
      }
      if (!(e instanceof ReportError) || e.message !== ACTION_ERRORS.report_busy) throw e;
      if (attempt === 0) {
        await wait(1500);
        continue;
      }
      if (newNote) throw new ReportError(REPORT_BUSY_FOR_REPORTER);
      return unchanged;
    }
  }
}

async function addUnderLease(
  admin: SupabaseClient,
  reporterId: string,
  input: ReportInput,
  reportId: string,
  details: string | null,
  now: Date,
  renew: () => Promise<void>,
  known?: ResolvedTarget,
): Promise<SubmitResult | null> {
  const { data, error: readError } = await admin
    .from("content_reports")
    .select("id,status,snapshot,evidence_paths,evidence_copies")
    .eq("id", reportId)
    .maybeSingle();
  if (readError) throw readError;
  const open = data as (OpenReport & { status: string }) | null;
  if (!open || open.status !== "open") return null;

  const at = now.toISOString();
  const snapshot = { ...(open.snapshot ?? {}) } as Row;
  let target: ResolvedTarget | null = known ?? null;
  if (!target) {
    try {
      target = await resolveReportTarget(admin, reporterId, input.target_type, input.target_id);
    } catch (e) {
      // The item is gone or out of reach now: the note is still added to the open report.
      if (!(e instanceof ReportError)) throw e;
    }
  }

  if (target) {
    // The first copy stays as it was; the item as it is now is added to the list of later states.
    const { messages, ...state } = target.snapshot;
    snapshot.updates = [...((snapshot.updates as Row[] | undefined) ?? []), { at, state }].slice(
      -KEPT_UPDATES,
    );
    if (Array.isArray(messages)) {
      const byId = new Map<string, Row>();
      for (const m of [
        ...((snapshot.messages as Row[] | undefined) ?? []),
        ...(messages as Row[]),
      ]) {
        byId.set(m.id as string, m);
      }
      snapshot.messages = Array.from(byId.values())
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, CONVERSATION_KEPT_MESSAGES);
    }
    // Someone who joined the chat since the first report can be acted on too.
    mergeChatMembers(snapshot, target.snapshot);
  }

  const notes = ((snapshot.notes as Array<{ text: string }> | undefined) ?? []).slice();
  const noteAdded = !!details && !notes.some((n) => n.text === details);
  if (noteAdded) notes.push({ at, text: details } as never);
  snapshot.notes = notes.slice(-KEPT_NOTES);

  const update: Row = { snapshot };
  let made: string[] = [];
  if (target && (target.evidencePaths.length || target.externalUrls.length)) {
    const had = open.evidence_copies ?? [];
    const { copies, failed, gone, refused } = await copyEvidence(
      admin,
      open.id,
      had,
      { paths: target.evidencePaths, urls: target.externalUrls },
      Number.POSITIVE_INFINITY,
      renew,
    );
    made = copies.filter((c) => !had.includes(c));
    update.evidence_copies = copies;
    update.evidence_paths = Array.from(
      new Set([...(open.evidence_paths ?? []), ...target.evidencePaths]),
    );
    const notCopied = [...failed, ...gone, ...refused];
    if (notCopied.length) {
      snapshot.evidence_not_copied = Array.from(
        new Set([...((snapshot.evidence_not_copied as string[] | undefined) ?? []), ...notCopied]),
      );
    }
  }
  await renew();
  const { data: saved, error } = await admin
    .from("content_reports")
    .update(update)
    .eq("id", open.id)
    .eq("status", "open")
    .select("id");
  if (error) throw error;
  if (!saved?.length) {
    // Closed meanwhile: the copies made here belong to no report. The caller files a new one.
    if (made.length) await admin.storage.from(EVIDENCE_BUCKET).remove(made);
    return null;
  }
  return { id: open.id, duplicate: true, noteAdded };
}

/**
 * True for accounts with the admin or moderator role. A failed read counts as not a moderator: it
 * is logged, and the page says only that it is for the team (user-safe-errors C50).
 */
export async function isModerator(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .in("role", ["admin", "moderator"]);
  if (error) {
    console.error("[reports] moderator check failed", userId, error);
    return false;
  }
  return (data ?? []).length > 0;
}

/** Ids per `in.(...)` filter, well under PostgREST's URL limit (about 39 characters each). */
export const ID_BATCH = 100;

/** The accounts a moderator suspended, or throws when the lookup fails. */
export async function suspendedIdsStrict(
  admin: SupabaseClient,
  ids: string[],
): Promise<Set<string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const out = new Set<string>();
  // In batches: a long id list in one GET would pass the gateway's URL limit.
  for (let i = 0; i < unique.length; i += ID_BATCH) {
    const { data, error } = await admin
      .from("account_suspensions")
      .select("user_id")
      .in("user_id", unique.slice(i, i + ID_BATCH));
    if (error) throw error;
    for (const r of (data ?? []) as Row[]) out.add(r.user_id as string);
  }
  return out;
}

/**
 * The accounts a moderator suspended, for profile lookups and search, which leave them out. A
 * failed lookup must not hide every profile: it is logged and no one counts as suspended (a
 * suspended profile is an empty shell anyway). Sign-in, billing, the relay and the review page use
 * suspendedIdsStrict.
 */
export async function suspendedIds(admin: SupabaseClient, ids: string[]): Promise<Set<string>> {
  try {
    return await suspendedIdsStrict(admin, ids);
  } catch (e) {
    console.error("[reports] suspension lookup failed", e instanceof Error ? e.message : e);
    return new Set();
  }
}

/** Throws for a suspended account, and when that can't be checked: paid plans and sign-in. */
export async function refuseIfSuspended(admin: SupabaseClient, userId: string): Promise<void> {
  let suspended: boolean;
  try {
    suspended = (await suspendedIdsStrict(admin, [userId])).has(userId);
  } catch (e) {
    console.error("[reports] suspension check failed", userId, e);
    throw new UserFacingError(
      "Couldn't check this account just now. Please try again.",
      "unavailable",
    );
  }
  if (suspended)
    throw new UserFacingError(`This account is suspended. Contact ${SAFETY_EMAIL}.`, "suspended");
}

export const REVIEW_ACTIONS = [
  "remove",
  "suspend",
  "report_to_authorities",
  "escalate",
  "dismiss",
] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

const REMOVABLE: Partial<Record<ReportTarget, string>> = {
  post: "posts",
  comment: "comments",
  message: "messages",
  story: "stories",
};

async function check(p: PromiseLike<{ error: unknown }>) {
  const { error } = await p;
  if (error) throw error;
}

/** Steps of a suspension that live outside this module; tests replace them. */
export interface SuspensionDeps {
  /**
   * Hides the account's SokoSauti listing ("hidden": its bookings, rates and payout records stay;
   * account deletion sends "deleted" instead). `suspended` also stops brands funding its bookings;
   * `cleared` (a profile a moderator cleared) does not. True once SokoSauti confirmed it.
   */
  hideInDirectory(userId: string, reason: HiddenReason): Promise<boolean>;
  stopBilling(userId: string): Promise<{ ok: boolean; subscriptions: number; reason?: string }>;
  /** brand.hold to SokoSauti for a suspended brand account. True once SokoSauti took it. */
  holdBrandAds?(brandUserId: string, on: boolean): Promise<boolean>;
}

const defaultDeps: SuspensionDeps = {
  async hideInDirectory(userId, reason) {
    const { pushToDirectory } = await import("@/lib/directory.server");
    return pushToDirectory(userId, "hidden", { reason });
  },
  async stopBilling(userId) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { stopCreatorBilling } = await import("@/lib/account-deletion.server");
    return stopCreatorBilling(supabaseAdmin as unknown as SupabaseClient, userId);
  },
  async holdBrandAds(brandUserId, on) {
    const { callSokoSautiAds } = await import("@/lib/sokosauti-sync.server");
    const res = await callSokoSautiAds("brand.hold", { brand_user_id: brandUserId, on }, 8_000);
    return res.status === 200 && res.json?.ok === true;
  },
};

type StoredReport = {
  id: string;
  status: string;
  target_type: ReportTarget;
  target_id: string | null;
  target_owner_id: string | null;
  reporter_id: string | null;
  reason: string;
  snapshot: Row | null;
  evidence_paths: string[] | null;
  evidence_copies: string[] | null;
  pending_files: string[] | null;
  takedown_started_at: string | null;
};

const ACTION_ERRORS: Record<string, string> = {
  report_not_open: "This report is no longer open, so it can't be dismissed.",
  report_not_found: "This report no longer exists.",
  report_dismissed: "This report was dismissed, so it takes no more actions.",
  report_busy:
    "Another action on this report is still running. Try again in a few minutes (an action that was cut off frees the report within 3 minutes).",
  lease_lost:
    "This action took too long and another one started on the report, so it stopped before changing anything else. Check the report's history and try again.",
  takedown_started:
    "Content was already taken down for this report, so it can't be dismissed: its evidence copies may be the only ones left.",
  owner_suspended:
    "The reported account is suspended and its content was removed, so this report can't be dismissed: its evidence copies may be the only ones left.",
  child_safety_already_open:
    "The same person already has an open child safety report on this item. Act on that report.",
};

/**
 * Deletes a report's private copies: those it lists, and anything else in its folder (a copy an
 * action made but never listed because it lost its lease midway). Throws when a list or delete
 * fails.
 */
async function removeReportCopies(admin: SupabaseClient, reportId: string, listed: string[]) {
  const folder = `reports/${reportId}`;
  const found: string[] = [];
  for (let offset = 0; ; offset += ACCOUNT_LIST_PAGE) {
    const { data, error } = await admin.storage
      .from(EVIDENCE_BUCKET)
      .list(folder, { limit: ACCOUNT_LIST_PAGE, offset });
    if (error) throw error;
    const page = data ?? [];
    found.push(...page.filter((o) => o.name).map((o) => `${folder}/${o.name}`));
    if (page.length < ACCOUNT_LIST_PAGE) break;
  }
  const all = Array.from(new Set([...listed, ...found]));
  for (let i = 0; i < all.length; i += ACCOUNT_LIST_PAGE) {
    const { error } = await admin.storage
      .from(EVIDENCE_BUCKET)
      .remove(all.slice(i, i + ACCOUNT_LIST_PAGE));
    if (error) throw error;
  }
}

/** After a lost lease: empties the report's folder again if a Dismiss closed it meanwhile. */
async function sweepIfDismissed(admin: SupabaseClient, reportId: string) {
  try {
    const { data } = await admin
      .from("content_reports")
      .select("status")
      .eq("id", reportId)
      .maybeSingle();
    if ((data as Row | null)?.status === "dismissed") await removeReportCopies(admin, reportId, []);
  } catch (e) {
    console.warn("[reports] dismissed report's copies not swept", reportId, String(e));
  }
}

/**
 * Runs `work` holding the report's lease (claim_report_action, 0019): a second action, or a
 * repeat report, is refused with report_busy until this one ends or the lease runs out. `renew`
 * extends the lease (extend_report_action) and throws lease_lost once another action has taken it:
 * work calls it before every destructive step, so it never acts on a report it no longer holds.
 */
async function withLease<T>(
  admin: SupabaseClient,
  reportId: string,
  seconds: number,
  work: (renew: () => Promise<void>) => Promise<T>,
): Promise<T> {
  const token = crypto.randomUUID();
  const { error } = await admin.rpc("claim_report_action", {
    _report_id: reportId,
    _seconds: seconds,
    _token: token,
  });
  if (error) {
    const key = ["report_busy", "report_not_found"].find((k) => error.message?.includes(k));
    if (key) throw new ReportError(ACTION_ERRORS[key]!);
    throw error;
  }
  const renew = async () => {
    const { error: extendError } = await admin.rpc("extend_report_action", {
      _report_id: reportId,
      _token: token,
      _seconds: seconds,
    });
    if (extendError) {
      if (extendError.message?.includes("lease_lost")) {
        throw new ReportError(ACTION_ERRORS.lease_lost!);
      }
      throw extendError;
    }
  };
  try {
    return await work(renew);
  } catch (e) {
    // Copies this action made after a Dismiss took the report over belong to no report: a
    // dismissed report takes no more actions, so its folder is emptied again.
    if (e instanceof ReportError && e.message === ACTION_ERRORS.lease_lost) {
      await sweepIfDismissed(admin, reportId);
    }
    throw e;
  } finally {
    const { error: releaseError } = await admin.rpc("release_report_action", {
      _report_id: reportId,
      _token: token,
    });
    // An unreleased lease only delays the next action until it runs out.
    if (releaseError) console.warn("[reports] lease not released", reportId, releaseError.message);
  }
}

async function record(
  admin: SupabaseClient,
  reportId: string,
  moderatorId: string,
  action: string,
  note: string | null,
  reference: string | null,
  detail: string | null,
): Promise<{ status: string; action_taken: string }> {
  const { data, error } = await admin.rpc("record_report_action", {
    _report_id: reportId,
    _moderator: moderatorId,
    _action: action,
    _note: note ?? "",
    _reference: reference ?? "",
    _detail: detail ?? "",
  });
  if (error) {
    const key = Object.keys(ACTION_ERRORS).find((k) => error.message?.includes(k));
    if (key) throw new ReportError(ACTION_ERRORS[key]!);
    throw error;
  }
  return data as { status: string; action_taken: string };
}

/** The files an item uses now: they may differ from the report's (a re-encoded video, a new photo). */
async function currentItemFiles(
  admin: SupabaseClient,
  report: StoredReport,
): Promise<{ paths: string[]; urls: string[] }> {
  if (!report.target_id) return { paths: [], urls: [] };
  let values: unknown[] = [];
  if (report.target_type === "post") {
    const { data } = await admin
      .from("posts")
      .select("cover_url,media_url,trailer_url,slides")
      .eq("id", report.target_id)
      .maybeSingle();
    const p = (data ?? {}) as Row;
    values = [p.cover_url, p.media_url, p.trailer_url, ...((p.slides as unknown[]) ?? [])];
  } else if (report.target_type === "story") {
    const { data } = await admin
      .from("stories")
      .select("media_url")
      .eq("id", report.target_id)
      .maybeSingle();
    values = [(data as Row | null)?.media_url];
  } else if (report.target_type === "profile") {
    const { data } = await admin
      .from("profiles")
      .select("avatar_url,cover_url")
      .eq("id", report.target_id)
      .maybeSingle();
    const p = (data ?? {}) as Row;
    values = [p.avatar_url, p.cover_url];
  }
  return { paths: paths(values), urls: urls(values) };
}

/** Kept in `pending_files`: storage paths, and external URLs whose evidence copy is owed. */
const isUrl = (f: string) => /^https?:\/\//i.test(f);

/** Saves the files the report still owes a takedown or an evidence copy (replacing the list). */
async function savePending(admin: SupabaseClient, report: StoredReport, files: string[]) {
  const pending = Array.from(new Set(files));
  await check(admin.from("content_reports").update({ pending_files: pending }).eq("id", report.id));
  report.pending_files = pending;
}

/**
 * Copies into evidence the files a moderator may take down for `owner` (and any external files),
 * at most `maxNew` new copies. `trusted` are files an earlier run found eligible (from
 * `pending_files`). Returns the ones safe to take down (copied), the ones still owed (copy failed,
 * not tried, external copy failed) and a note for the history, so the moderator repeats the action.
 */
async function secure(
  admin: SupabaseClient,
  report: StoredReport,
  owner: string | null,
  files: string[],
  externals: string[],
  opts: { trusted?: string[]; maxNew?: number; renew?: () => Promise<void> } = {},
): Promise<{ eligible: string[]; safe: string[]; owed: string[]; problems: string[] }> {
  const itemFiles = new Set([...files, ...(opts.trusted ?? [])]);
  const eligible = Array.from(new Set(files)).filter((f) => takedownAllowed(owner, f, itemFiles));
  const { copies, copied, failed, skipped, gone, refused } = await copyEvidence(
    admin,
    report.id,
    report.evidence_copies ?? [],
    { paths: eligible, urls: externals },
    opts.maxNew,
    opts.renew,
  );
  await opts.renew?.();
  await saveCopies(admin, report.id, copies);
  report.evidence_copies = copies;
  const safe = eligible.filter((f) => copied.has(f));
  const failedPaths = eligible.filter((f) => failed.includes(f));
  const skippedPaths = eligible.filter((f) => skipped.includes(f));
  // External files worth trying again; refused ones (a host that isn't allowed, a 4xx) never are.
  const owedUrls = externals.filter((u) => !copied.has(u) && !refused.includes(u));
  const problems: string[] = [];
  if (gone.length) {
    problems.push(`${gone.length} files were already gone from storage (nothing left to copy)`);
  }
  if (refused.length) {
    problems.push(
      `${refused.length} external files can't be copied (host not allowed, or gone): ${refused.slice(0, 3).join(", ")}${refused.length > 3 ? ", …" : ""}`,
    );
  }
  if (failedPaths.length) {
    problems.push(
      `${failedPaths.length} files LEFT PUBLIC because their evidence copy failed: repeat this action`,
    );
  }
  if (skippedPaths.length) {
    problems.push(
      `${skippedPaths.length} files LEFT PUBLIC (over the ${ACCOUNT_EVIDENCE_LIMIT}-file limit per run): repeat this action`,
    );
  }
  if (owedUrls.length) {
    problems.push(
      `${owedUrls.length} external files not copied into evidence (their links are kept in the report): repeat this action`,
    );
  }
  return { eligible, safe, owed: [...failedPaths, ...skippedPaths, ...owedUrls], problems };
}

/** Every file account_storage_paths lists, page by page (PostgREST stops at 1,000 rows a call). */
async function listAccountFiles(
  admin: SupabaseClient,
  owner: string,
): Promise<{ files: string[]; complete: boolean }> {
  const files: string[] = [];
  for (let from = 0; from < ACCOUNT_LIST_MAX; from += ACCOUNT_LIST_PAGE) {
    const { data, error } = await admin
      .rpc("account_storage_paths", { _user_id: owner })
      .range(from, from + ACCOUNT_LIST_PAGE - 1);
    if (error) throw error;
    const page = (data ?? []) as string[];
    files.push(...page);
    if (page.length < ACCOUNT_LIST_PAGE) return { files, complete: true };
  }
  return { files, complete: false };
}

/**
 * Marks the report's takedown as started (takedown_started_at, 0019), before the first
 * destructive step: from then on it can't be dismissed, since its copies may be the only ones.
 */
async function startTakedown(admin: SupabaseClient, report: StoredReport, now: Date) {
  if (report.takedown_started_at) return;
  await check(
    admin
      .from("content_reports")
      .update({ takedown_started_at: now.toISOString() })
      .eq("id", report.id)
      .is("takedown_started_at", null),
  );
  report.takedown_started_at = now.toISOString();
}

/**
 * The brands' Ad Manager copies of a post a moderator removes, or of an account being suspended
 * (AD-SPEC 7.4): each copy's files go into the report's evidence first, copied in-bucket from
 * brand-ads; then the copy is purged with a notice and SokoSauti is told at once (asset.blocked; the
 * storage-cleanup cron's outbox repeats what didn't arrive). A copy whose evidence copy failed is
 * never purged: it is held from every other purge (SokoSauti's asset.delete included) and the history
 * says to repeat the action. Nothing to do before migration 0023. Never throws: a failure is a line
 * in the history.
 */
async function takeDownBrandCopies(
  admin: SupabaseClient,
  report: StoredReport,
  target: { postId: string } | { creatorId: string },
  reason: "moderation" | "child_safety" | "creator_suspended",
  renew: () => Promise<void>,
): Promise<string[]> {
  try {
    const ads = await import("@/lib/brand-ads.server");
    const copies = await ads.liveCopies(admin, target);
    if (!copies.length) return [];
    const purged: string[] = [];
    let held = 0;
    for (const c of copies) {
      const result = await copyEvidence(
        admin,
        report.id,
        report.evidence_copies ?? [],
        { paths: c.paths, bucket: ads.BRAND_ADS_BUCKET },
        Number.POSITIVE_INFINITY,
        renew,
      );
      await renew();
      await saveCopies(admin, report.id, result.copies);
      report.evidence_copies = result.copies;
      if (result.failed.length || result.skipped.length) {
        await ads.holdForEvidence(admin, c.assetId);
        held += 1;
        continue;
      }
      const paths = await ads.purgeCopy(admin, c.assetId, reason, {
        notice: reason,
        moderator: true,
        reportId: report.id,
      });
      await ads.removeNow(admin, paths);
      purged.push(c.assetId);
    }
    const lines: string[] = [];
    if (purged.length) {
      const told = await ads.sendBlockedNotices(admin, purged);
      lines.push(
        `${purged.length} brand ad copies copied to evidence and deleted; SokoSauti ${
          told.sent === purged.length
            ? "told"
            : "not told yet (the cleanup job retries every 10 minutes)"
        }`,
      );
    }
    if (held) {
      lines.push(
        `${held} brand ad copies KEPT because their evidence copy failed: repeat this action`,
      );
    }
    return lines;
  } catch (e) {
    console.error("[reports] brand ad copies not taken down", report.id, e);
    return ["brand ad copies NOT taken down: repeat this action"];
  }
}

/**
 * Every live brand copy of a creator being suspended is held from all but a moderator's purge
 * (holdForEvidence), so the purge SokoSauti asks for after the directory hide is refused (409
 * held_for_report) until takeDownBrandCopies has copied them into evidence. Nothing before 0023.
 */
async function holdBrandCopies(admin: SupabaseClient, owner: string): Promise<string | null> {
  try {
    const ads = await import("@/lib/brand-ads.server");
    for (const c of await ads.liveCopies(admin, { creatorId: owner })) {
      await ads.holdForEvidence(admin, c.assetId);
    }
    return null;
  } catch (e) {
    console.error("[reports] brand ad copies not held", owner, e);
    return "brand ad copies NOT held before the directory hide: repeat the suspension steps";
  }
}

/**
 * A brand's own account here (it signed in from SokoSauti) is being suspended: SokoSauti holds the
 * brand's ads (brand.hold); its saved copies stay. Nothing for a creator's account.
 */
async function holdBrandAds(
  admin: SupabaseClient,
  owner: string,
  deps: SuspensionDeps,
): Promise<string | null> {
  try {
    const { data, error } = await admin
      .from("brand_identities")
      .select("sokosauti_brand_user_id")
      .eq("user_id", owner)
      .maybeSingle();
    if (error) throw error;
    const brandUserId = (data as { sokosauti_brand_user_id?: string | null } | null)
      ?.sokosauti_brand_user_id;
    if (!brandUserId) return null;
    const hold = deps.holdBrandAds ?? defaultDeps.holdBrandAds!;
    return (await hold(brandUserId, true))
      ? "the brand's SokoSauti ads held"
      : "SokoSauti brand ad hold NOT confirmed: repeat the suspension steps";
  } catch (e) {
    console.error("[reports] brand ad hold failed", owner, e);
    return "SokoSauti brand ad hold FAILED: repeat the suspension steps";
  }
}

/** Suspends one account. Returns what was done, for the report's history. */
async function suspendAccount(
  admin: SupabaseClient,
  report: StoredReport,
  owner: string,
  moderatorId: string,
  deps: SuspensionDeps,
  now: Date,
  renew: () => Promise<void>,
): Promise<string> {
  const done: string[] = [];
  await startTakedown(admin, report, now);

  // The suspension row first: from here the 0018 triggers and storage policies refuse the account's
  // new posts, stories, comments, messages, profile edits and uploads, and (0019) its deletes.
  await check(
    admin.from("account_suspensions").upsert(
      {
        user_id: owner,
        report_id: report.id,
        reason: `Report ${report.id}: ${report.reason}`,
        suspended_by: moderatorId,
        created_at: now.toISOString(),
      },
      { onConflict: "user_id", ignoreDuplicates: true },
    ),
  );
  const { error: banError } = await admin.auth.admin.updateUserById(owner, {
    ban_duration: SUSPENSION_BAN,
  });
  // A deleted account cannot sign in anyway; anything else stops the suspension here.
  if (banError && !/not.?found/i.test(banError.message)) throw banError;
  const { error: sessionError } = await admin.rpc("revoke_user_sessions", { _user_id: owner });
  if (sessionError) throw sessionError;
  done.push("suspended, sign-in banned, sessions ended");

  // The brands' copies of the account's work are held first: the hide below makes SokoSauti block
  // their ad files and ask for them to be deleted (asset.delete) within minutes, and only the
  // takedown further down (a moderator's purge) may delete them, after their evidence copy.
  const copiesHeld = await holdBrandCopies(admin, owner);
  if (copiesHeld) done.push(copiesHeld);

  // The listing and billing don't depend on the evidence: they go next, so a failure in the file
  // steps below never leaves the account listed or paying.
  try {
    done.push(
      (await deps.hideInDirectory(owner, "suspended"))
        ? "hidden in the SokoSauti directory"
        : "SokoSauti directory hide NOT confirmed: repeat the suspension steps",
    );
  } catch (e) {
    console.error("[reports] directory hide failed", owner, e);
    done.push("SokoSauti directory hide FAILED: repeat the suspension steps");
  }
  try {
    const billing = await deps.stopBilling(owner);
    done.push(
      billing.ok
        ? `billing stopped (${billing.subscriptions} subscriptions)`
        : `billing NOT stopped (${billing.reason ?? "unknown"}): repeat the suspension steps`,
    );
  } catch (e) {
    console.error("[reports] billing stop failed", owner, e);
    done.push("billing stop FAILED: repeat the suspension steps");
  }
  const brandHold = await holdBrandAds(admin, owner, deps);
  if (brandHold) done.push(brandHold);
  await renew();

  // Who it is, for a chat member chosen at review time.
  const snapshot = (report.snapshot ?? {}) as Row;
  const kept = (snapshot.owner as Row | undefined)?.id === owner;
  if (!kept) {
    const identities = ((snapshot.identities as Row[] | undefined) ?? []).filter(
      (i) => i.id !== owner,
    );
    identities.push(await identity(admin, owner));
    report.snapshot = { ...snapshot, identities };
    await check(
      admin.from("content_reports").update({ snapshot: report.snapshot }).eq("id", report.id),
    );
  }

  // Evidence, before anything is deleted: the reported item's files as they are now, every file of
  // the account (its folders, avatars, and its posts' trailers in a helper's folder), and whatever
  // an earlier run still owes.
  const owedBefore = report.pending_files ?? [];
  const item = await currentItemFiles(admin, report);
  const reported = Array.from(new Set([...item.paths, ...(report.evidence_paths ?? [])]));
  const listing = await listAccountFiles(admin, owner);
  const accountFiles = Array.from(
    new Set([...listing.files, ...owedBefore.filter((f) => !isUrl(f))]),
  ).filter((f) => !reported.includes(f));
  const { data: profile } = await admin
    .from("profiles")
    .select("avatar_url,cover_url")
    .eq("id", owner)
    .maybeSingle();
  const externals = Array.from(
    new Set([
      ...urls([(profile as Row | null)?.avatar_url, (profile as Row | null)?.cover_url]),
      ...owedBefore.filter(isUrl),
    ]),
  ).filter((u) => !item.urls.includes(u));
  const trusted = [...owedBefore, ...listing.files];

  const reportedFiles = await secure(admin, report, owner, reported, item.urls, {
    trusted,
    renew,
  });
  // Files copied by an earlier run count as safe again (re-queued, a no-op if still queued); the
  // limit applies to new copies, so repeating the steps works through a large account.
  const account = await secure(admin, report, owner, accountFiles, externals, {
    trusted,
    maxNew: ACCOUNT_EVIDENCE_LIMIT,
    renew,
  });
  // What an earlier run owes for another account (a second member of the chat) stays owed.
  const handled = new Set([
    ...reportedFiles.eligible,
    ...account.eligible,
    ...item.urls,
    ...externals,
  ]);
  const othersOwed = owedBefore.filter((f) => !handled.has(f));
  // Everything found is owed until it is down or queued: saved before the rows that led to some of
  // it (a post's trailer in a helper's folder) are deleted, so a repeat still reaches it.
  await savePending(admin, report, [
    ...othersOwed,
    ...reportedFiles.eligible,
    ...reportedFiles.owed,
    ...account.eligible,
    ...account.owed,
  ]);

  await renew();
  await check(
    admin
      .from("profiles")
      .update({
        display_name: "Suspended account",
        bio: null,
        avatar_url: null,
        cover_url: null,
        disabled: true,
      })
      .eq("id", owner),
  );
  // Booked posts go as moderation removals (the withdraw outbox tells SokoSauti; nothing frozen).
  const { markRemovedByModeration } = await import("@/lib/booked-posts.server");
  await markRemovedByModeration(admin, { creatorId: owner }, report.reason === "child_safety");
  // Every brand's copy of the account's work: into evidence, then deleted (SokoSauti is told).
  done.push(
    ...(await takeDownBrandCopies(
      admin,
      report,
      { creatorId: owner },
      report.reason === "child_safety" ? "child_safety" : "creator_suspended",
      renew,
    )),
  );
  await check(admin.from("posts").delete().eq("creator_id", owner));
  await check(admin.from("stories").delete().eq("user_id", owner));
  await check(admin.from("comments").delete().eq("user_id", owner));
  done.push("profile cleared, posts, stories and comments removed");

  // With the rows gone, the reported files come down now; the account's other files go to the
  // storage cleanup worker (it runs every 10 minutes and keeps a file another post still uses).
  await renew();
  const removed = await takeDownPublicFiles(admin, reportedFiles.safe);
  await queueFiles(admin, account.safe);
  await savePending(admin, report, [...othersOwed, ...reportedFiles.owed, ...account.owed]);
  done.push(
    `${removed} reported files taken down, ${account.safe.length} account files copied to evidence and queued for deletion`,
  );
  done.push(...reportedFiles.problems, ...account.problems);
  if (!listing.complete) {
    done.push(
      `the account has more than ${ACCOUNT_LIST_MAX} files: repeat the suspension steps until this note is gone`,
    );
  }
  return done.join("; ");
}

/**
 * One moderator action on a report (see the top of this file), holding the report's lease. For a
 * chat report, `user_id` names the member to suspend and `message_id` the message to remove; both
 * must belong to the chat.
 */
export async function actOnReport(
  admin: SupabaseClient,
  moderatorId: string,
  input: {
    report_id: string;
    action: ReviewAction;
    note: string | null;
    authority_reference: string | null;
    user_id?: string | null;
    message_id?: string | null;
  },
  now: Date = new Date(),
  deps: SuspensionDeps = defaultDeps,
): Promise<{ status: string; action_taken: string }> {
  if (!REVIEW_ACTIONS.includes(input.action)) throw new ReportError("Unknown action.");
  const seconds =
    input.action === "suspend"
      ? LEASE_SECONDS.suspend
      : input.action === "remove"
        ? LEASE_SECONDS.remove
        : LEASE_SECONDS.other;
  return withLease(admin, input.report_id, seconds, (renew) =>
    actUnderLease(admin, moderatorId, input, now, deps, renew),
  );
}

async function actUnderLease(
  admin: SupabaseClient,
  moderatorId: string,
  input: Parameters<typeof actOnReport>[2],
  now: Date,
  deps: SuspensionDeps,
  renew: () => Promise<void>,
): Promise<{ status: string; action_taken: string }> {
  const { data, error } = await admin
    .from("content_reports")
    .select(
      "id,status,target_type,target_id,target_owner_id,reporter_id,reason,snapshot,evidence_paths,evidence_copies,pending_files,takedown_started_at",
    )
    .eq("id", input.report_id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ReportError("This report no longer exists.");
  const report = data as StoredReport;
  // Read under the lease, so it holds until this action ends; record_report_action checks again.
  if (report.status === "dismissed") throw new ReportError(ACTION_ERRORS.report_dismissed!);
  // The lease is checked once more right before the action is recorded.
  const say = async (
    action: string,
    detail: string | null = null,
    reference: string | null = null,
  ) => {
    await renew();
    return record(admin, report.id, moderatorId, action, input.note, reference, detail);
  };

  switch (input.action) {
    case "remove": {
      if (report.target_type === "conversation") {
        const messageId = input.message_id;
        if (!messageId) throw new ReportError("Choose the message to remove.");
        const kept = ((report.snapshot?.messages as Row[] | undefined) ?? []).some(
          (m) => m.id === messageId,
        );
        if (!kept) throw new ReportError("That message is not in the reported chat.");
        const { data: msg } = await admin
          .from("messages")
          .select("id,conversation_id")
          .eq("id", messageId)
          .maybeSingle();
        if (!msg) throw new ReportError("This message was already removed.");
        if ((msg as Row).conversation_id !== report.target_id) {
          throw new ReportError("That message is not in the reported chat.");
        }
        // The report's copy of the chat is now the only copy of this message.
        await startTakedown(admin, report, now);
        await check(admin.from("messages").delete().eq("id", messageId));
        return say("removed", `message ${messageId} removed`);
      }
      const isProfile = report.target_type === "profile" && !!report.target_id;
      const table = REMOVABLE[report.target_type];
      if (!isProfile && (!table || !report.target_id)) {
        throw new ReportError(
          "There is no single item to remove for this report. Suspend the account instead.",
        );
      }
      // The item's files as they are now, as reported, and as an earlier run left them owed.
      const owner = report.target_owner_id;
      const owedBefore = report.pending_files ?? [];
      const item = await currentItemFiles(admin, report);
      const files = Array.from(
        new Set([
          ...item.paths,
          ...(report.evidence_paths ?? []),
          ...owedBefore.filter((f) => !isUrl(f)),
        ]),
      );
      const externals = Array.from(new Set([...item.urls, ...owedBefore.filter(isUrl)]));
      const secured = await secure(admin, report, owner, files, externals, {
        trusted: owedBefore,
        maxNew: ACCOUNT_EVIDENCE_LIMIT,
        renew,
      });
      // What an earlier suspension owes for another account stays owed.
      const handled = new Set([...secured.eligible, ...externals]);
      const othersOwed = owedBefore.filter((f) => !handled.has(f));
      // Owed until down, saved before the row that points at them changes.
      await savePending(admin, report, [...othersOwed, ...secured.eligible, ...secured.owed]);
      await startTakedown(admin, report, now);
      await renew();
      if (isProfile) {
        await check(
          admin
            .from("profiles")
            .update({ bio: null, avatar_url: null, cover_url: null })
            .eq("id", report.target_id!),
        );
      } else {
        if (report.target_type === "post") {
          // A booked post: SokoSauti hears a moderation withdraw (the outbox) and its files are
          // never frozen for the brand.
          const { markRemovedByModeration } = await import("@/lib/booked-posts.server");
          await markRemovedByModeration(
            admin,
            { postId: report.target_id! },
            report.reason === "child_safety",
          );
          // The brands' Ad Manager copies of the post: into evidence, then deleted.
          secured.problems.push(
            ...(await takeDownBrandCopies(
              admin,
              report,
              { postId: report.target_id! },
              report.reason === "child_safety" ? "child_safety" : "moderation",
              renew,
            )),
          );
        }
        await check(admin.from(table!).delete().eq("id", report.target_id!));
      }
      await renew();
      const takenDown = await takeDownPublicFiles(admin, secured.safe);
      await savePending(admin, report, [...othersOwed, ...secured.owed]);
      if (!isProfile) {
        return say(
          "removed",
          [
            `${REPORT_TARGET_LABEL[report.target_type]} removed, ${takenDown} files taken down`,
            ...secured.problems,
          ].join("; "),
        );
      }
      // A suspended account stays "suspended" on SokoSauti (its bookings can't be funded); a
      // failed check counts as suspended.
      // A failed check sends "cleared", which SokoSauti never lets replace a stored "suspended";
      // the history says so, since "suspended" there would block an innocent creator's payments.
      const ownerSuspended = await suspendedIdsStrict(admin, [report.target_id!]).then(
        (ids) => ids.has(report.target_id!),
        () => null,
      );
      let listing: string;
      try {
        listing = (await deps.hideInDirectory(
          report.target_id!,
          ownerSuspended ? "suspended" : "cleared",
        ))
          ? ownerSuspended
            ? "SokoSauti listing stays hidden (the account is suspended)"
            : "SokoSauti listing hidden until the profile is complete again"
          : "SokoSauti listing hide NOT confirmed: repeat this action";
      } catch {
        listing = "SokoSauti listing hide FAILED: repeat this action";
      }
      if (ownerSuspended === null) {
        listing +=
          "; suspension check failed: if the account is suspended, repeat the suspension steps";
      }
      return say(
        "removed",
        [
          `profile photos and bio cleared, ${takenDown} files taken down`,
          listing,
          ...secured.problems,
        ].join("; "),
      );
    }
    case "suspend": {
      let owner = report.target_owner_id;
      if (report.target_type === "conversation" && input.user_id) {
        const members = (report.snapshot?.participants as string[] | undefined) ?? [];
        if (!members.includes(input.user_id) || input.user_id === report.reporter_id) {
          throw new ReportError("That account is not in the reported chat.");
        }
        owner = input.user_id;
      }
      if (!owner) throw new ReportError("Choose the account to suspend.");
      if (owner === moderatorId) throw new ReportError("You can't suspend your own account.");
      const detail = await suspendAccount(admin, report, owner, moderatorId, deps, now, renew);
      return say("suspended", `${owner}: ${detail}`);
    }
    case "report_to_authorities": {
      const ref = input.authority_reference?.trim();
      if (!ref) throw new ReportError("Add the reference number the authority gave you.");
      return say("reported_to_authorities", null, ref.slice(0, 200));
    }
    case "escalate": {
      if (report.status !== "open") throw new ReportError("Only an open report can be escalated.");
      if (report.reason === "child_safety") {
        throw new ReportError("This is already a child safety report.");
      }
      return say("escalated", `reason was ${report.reason}`);
    }
    case "dismiss": {
      if (report.status !== "open") throw new ReportError(ACTION_ERRORS.report_not_open!);
      // A takedown that started (even one cut off before it recorded itself) may have left these
      // copies as the only ones; so may a suspension of the reported account (it removed all its
      // content), whichever report it came from, and one from before takedown_started_at.
      if (report.takedown_started_at) throw new ReportError(ACTION_ERRORS.takedown_started!);
      const { data: suspensions, error: suspensionError } = await admin
        .from("account_suspensions")
        .select("user_id,report_id")
        .or(
          report.target_owner_id
            ? `report_id.eq.${report.id},user_id.eq.${report.target_owner_id}`
            : `report_id.eq.${report.id}`,
        )
        .limit(1);
      if (suspensionError) throw suspensionError;
      const suspension = (suspensions ?? [])[0] as Row | undefined;
      if (suspension) {
        throw new ReportError(
          suspension.report_id === report.id
            ? ACTION_ERRORS.takedown_started!
            : ACTION_ERRORS.owner_suspended!,
        );
      }
      // Under the lease no other action is copying or relying on these. The copies go first: if
      // their deletion fails, nothing is dismissed and the moderator can try again.
      await renew();
      try {
        await removeReportCopies(admin, report.id, report.evidence_copies ?? []);
      } catch {
        throw new ReportError("The evidence copies could not be deleted. Try again.");
      }
      await check(
        admin
          .from("content_reports")
          .update({ evidence_copies: [], pending_files: [], snapshot: { redacted: true } })
          .eq("id", report.id),
      );
      const dismissed = await say("dismissed", "evidence copies and the copy of the item deleted");
      // A copy a cut-off action uploaded after the listing above is in the folder too: one more
      // sweep while this lease is still held. A copy landing later is swept by that action itself,
      // which now reads "dismissed" when its next renewal fails.
      await removeReportCopies(admin, report.id, []).catch((e) =>
        console.warn("[reports] second sweep after dismissal failed", report.id, String(e)),
      );
      return dismissed;
    }
    default:
      throw new ReportError("Unknown action.");
  }
}

/** Short-lived links to a report's private copies, for the moderator page. */
export async function evidenceLinks(admin: SupabaseClient, copies: string[]): Promise<string[]> {
  if (copies.length === 0) return [];
  const { data, error } = await admin.storage
    .from(EVIDENCE_BUCKET)
    .createSignedUrls(copies, EVIDENCE_URL_SECONDS);
  if (error) {
    console.error("[reports] evidence links failed", error.message);
    return [];
  }
  return (data ?? []).map((d) => d.signedUrl).filter((u): u is string => !!u);
}
