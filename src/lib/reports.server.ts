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
// /admin/reports, through actOnReport. Before any public file is taken down it is copied into
// evidence; a file whose copy fails stays where it is, and the action says so, so the moderator
// can repeat it. Files are taken down only from the reported account's own folders.
// - remove: deletes the reported post, comment, message or story (or clears a reported profile's
//   photos and bio and takes its SokoSauti listing down) with the item's current and reported
//   files;
// - suspend: records the suspension first (the 0018 triggers and storage policies then refuse the
//   account's new posts, stories, comments, messages, profile edits and uploads), bans sign-in,
//   ends sessions, copies the account's files into evidence, clears the profile, deletes its
//   posts, stories and comments, takes the reported files down and queues the rest, takes it out
//   of the SokoSauti directory and stops its Premium billing. Every step is safe to repeat;
//   "Repeat suspension steps" on the review page runs them again;
// - report_to_authorities: records the reference the authority gave;
// - escalate: makes an open report a child-safety report;
// - dismiss: deletes an open report's private copies and its copy of the item, then closes it.
// record_report_action (0018) writes each action atomically and keeps the history; a dismissed
// report takes no more actions.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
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
/** Long enough to be permanent: Supabase Auth has no "forever". */
export const SUSPENSION_BAN = "876000h";
/** Public bucket of the app's media, and the private bucket of report evidence. */
export const PUBLIC_BUCKET = "creator-media";
export const EVIDENCE_BUCKET = "safety-evidence";
/** Most of an account's files one suspension copies; the rest stay public and are listed. */
export const ACCOUNT_EVIDENCE_LIMIT = 1000;
/** Largest external image (a brand logo) copied into evidence. */
export const MAX_EXTERNAL_EVIDENCE_BYTES = 25 * 1024 * 1024;
/** How long a moderator's evidence link works. */
export const EVIDENCE_URL_SECONDS = 300;

/** A refusal the reporter or moderator should read as given. */
export class ReportError extends Error {}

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
const NORM_TRAILER = /^[0-9a-f-]{36}\/[0-9]+-norm\.mp4$/;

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
 * Google profile photos), over https, without following redirects: a reported user cannot make the
 * server call a host of their choosing.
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
      const { data, error } = await admin
        .from("posts")
        .select(
          "id,creator_id,type,title,caption,cover_url,media_url,trailer_url,slides,created_at",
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
  /** Sources that could not be copied. */
  failed: string[];
}

/**
 * Copies files into the private evidence bucket, skipping sources the report already has a copy
 * of. Never throws: a report is kept even when a copy fails, and the caller records the failures.
 */
export async function copyEvidence(
  admin: SupabaseClient,
  reportId: string,
  have: string[],
  sources: { paths: string[]; urls?: string[] },
): Promise<CopyResult> {
  const copies = new Set(have);
  const copied = new Set<string>();
  const failed: string[] = [];
  for (const path of sources.paths) {
    const dest = evidenceDest(reportId, path);
    if (copies.has(dest)) {
      copied.add(path);
      continue;
    }
    try {
      const { error } = await admin.storage
        .from(PUBLIC_BUCKET)
        .copy(path, dest, { destinationBucket: EVIDENCE_BUCKET });
      if (error && !/already exists|duplicate/i.test(String(error.message))) throw error;
      copies.add(dest);
      copied.add(path);
    } catch (e) {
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
    try {
      if (!externalEvidenceAllowed(url)) throw new Error("host not allowed");
      const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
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
      console.warn("[reports] external evidence copy failed", reportId, url, String(e));
      failed.push(url);
    }
  }
  return { copies: Array.from(copies), copied, failed };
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
  | { id: string; duplicate: true; noteAdded: boolean };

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
 * for the same reason, and that is still open, is added to that report instead (also past the
 * hourly limit, as it adds no row). Copying a new report's files is the caller's next step
 * (storeReportEvidence), after the safety inbox is told.
 */
export async function submitReport(
  admin: SupabaseClient,
  reporterId: string,
  input: ReportInput,
  now: Date = new Date(),
): Promise<SubmitResult> {
  const details = input.details?.trim() || null;
  const open = await findOpenReport(admin, reporterId, input);
  if (open) return addToOpenReport(admin, reporterId, input, open, details, now);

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
    if (raced) return addToOpenReport(admin, reporterId, input, raced, details, now, target);
  }
  throw new ReportError("Couldn't send your report. Please try again.");
}

/** Copies a new report's files into private evidence and records what could not be copied. */
export async function storeReportEvidence(
  admin: SupabaseClient,
  reportId: string,
  target: ResolvedTarget,
): Promise<void> {
  if (!target.evidencePaths.length && !target.externalUrls.length) return;
  const { copies, failed } = await copyEvidence(admin, reportId, [], {
    paths: target.evidencePaths,
    urls: target.externalUrls,
  });
  const { error } = await admin
    .from("content_reports")
    .update({
      evidence_copies: copies,
      ...(failed.length ? { snapshot: { ...target.snapshot, evidence_not_copied: failed } } : {}),
    })
    .eq("id", reportId);
  if (error) console.error("[reports] evidence copies not recorded", reportId, error.message);
}

async function addToOpenReport(
  admin: SupabaseClient,
  reporterId: string,
  input: ReportInput,
  open: OpenReport,
  details: string | null,
  now: Date,
  known?: ResolvedTarget,
): Promise<SubmitResult> {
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
  }

  const notes = ((snapshot.notes as Array<{ text: string }> | undefined) ?? []).slice();
  const noteAdded = !!details && !notes.some((n) => n.text === details);
  if (noteAdded) notes.push({ at, text: details } as never);
  snapshot.notes = notes;

  const update: Row = { snapshot };
  if (target && (target.evidencePaths.length || target.externalUrls.length)) {
    const { copies, failed } = await copyEvidence(admin, open.id, open.evidence_copies ?? [], {
      paths: target.evidencePaths,
      urls: target.externalUrls,
    });
    update.evidence_copies = copies;
    update.evidence_paths = Array.from(
      new Set([...(open.evidence_paths ?? []), ...target.evidencePaths]),
    );
    if (failed.length) {
      snapshot.evidence_not_copied = Array.from(
        new Set([...((snapshot.evidence_not_copied as string[] | undefined) ?? []), ...failed]),
      );
    }
  }
  const { error } = await admin.from("content_reports").update(update).eq("id", open.id);
  if (error) throw error;
  return { id: open.id, duplicate: true, noteAdded };
}

/** True for accounts with the admin or moderator role. */
export async function isModerator(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .in("role", ["admin", "moderator"]);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** The accounts a moderator suspended: profile lookups and search leave them out. */
export async function suspendedIds(admin: SupabaseClient, ids: string[]): Promise<Set<string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return new Set();
  const { data, error } = await admin
    .from("account_suspensions")
    .select("user_id")
    .in("user_id", unique);
  // A failed lookup must not hide every profile: log it and treat no one as suspended.
  if (error) {
    console.error("[reports] suspension lookup failed", error.message);
    return new Set();
  }
  return new Set(((data ?? []) as Row[]).map((r) => r.user_id as string));
}

/** Throws for a suspended account: paid plans and brand sign-in refuse it. */
export async function refuseIfSuspended(admin: SupabaseClient, userId: string): Promise<void> {
  if ((await suspendedIds(admin, [userId])).has(userId)) {
    throw new Error(`This account is suspended. Contact ${SAFETY_EMAIL}.`);
  }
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
  removeFromDirectory(userId: string): Promise<boolean>;
  stopBilling(userId: string): Promise<{ ok: boolean; subscriptions: number; reason?: string }>;
}

const defaultDeps: SuspensionDeps = {
  async removeFromDirectory(userId) {
    const { pushToDirectory } = await import("@/lib/directory.server");
    return pushToDirectory(userId, "deleted");
  },
  async stopBilling(userId) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { stopCreatorBilling } = await import("@/lib/account-deletion.server");
    return stopCreatorBilling(supabaseAdmin as unknown as SupabaseClient, userId);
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
};

const ACTION_ERRORS: Record<string, string> = {
  report_not_open: "This report is no longer open, so it can't be dismissed.",
  report_not_found: "This report no longer exists.",
  report_dismissed: "This report was dismissed, so it takes no more actions.",
  child_safety_already_open:
    "The same person already has an open child safety report on this item. Act on that report.",
};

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

/**
 * Copies into evidence the files a moderator may take down for `owner` (and any external files).
 * Returns the ones safe to take down (copied) and a note for the history naming what stays public
 * because its copy failed, so the moderator repeats the action.
 */
async function secure(
  admin: SupabaseClient,
  report: StoredReport,
  owner: string | null,
  files: string[],
  externals: string[],
): Promise<{ safe: string[]; problems: string[] }> {
  const itemFiles = new Set(files);
  const eligible = files.filter((f) => takedownAllowed(owner, f, itemFiles));
  const { copies, copied, failed } = await copyEvidence(
    admin,
    report.id,
    report.evidence_copies ?? [],
    { paths: eligible, urls: externals },
  );
  await saveCopies(admin, report.id, copies);
  report.evidence_copies = copies;
  const safe = eligible.filter((f) => copied.has(f));
  const problems: string[] = [];
  const leftPublic = eligible.length - safe.length;
  if (leftPublic) {
    problems.push(
      `${leftPublic} files LEFT PUBLIC because their evidence copy failed: repeat this action`,
    );
  }
  const externalFailed = failed.length - leftPublic;
  if (externalFailed > 0) problems.push(`${externalFailed} external files not copied`);
  return { safe, problems };
}

/** Suspends one account. Returns what was done, for the report's history. */
async function suspendAccount(
  admin: SupabaseClient,
  report: StoredReport,
  owner: string,
  moderatorId: string,
  deps: SuspensionDeps,
  now: Date,
): Promise<string> {
  const done: string[] = [];

  // The suspension row first: from here the 0018 triggers and storage policies refuse the account's
  // new posts, stories, comments, messages, profile edits and uploads.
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

  // Evidence, before anything is deleted: the reported item's files as they are now, then every
  // file of the account (its folders, avatars, and its posts' trailers in a helper's folder).
  const item = await currentItemFiles(admin, report);
  const reported = Array.from(new Set([...item.paths, ...(report.evidence_paths ?? [])]));
  const { data: listed, error: listError } = await admin.rpc("account_storage_paths", {
    _user_id: owner,
  });
  if (listError) throw listError;
  const accountFiles = ((listed ?? []) as string[]).filter((f) => !reported.includes(f));
  const { data: profile } = await admin
    .from("profiles")
    .select("avatar_url,cover_url")
    .eq("id", owner)
    .maybeSingle();
  const externals = urls([(profile as Row | null)?.avatar_url, (profile as Row | null)?.cover_url]);

  const reportedFiles = await secure(admin, report, owner, reported, item.urls);
  // Files copied by an earlier run of these steps are queued again (a no-op if still queued); the
  // limit applies to the files not copied yet, so repeating the steps works through a large account.
  const have = new Set(report.evidence_copies ?? []);
  const already = accountFiles.filter(
    (f) => have.has(evidenceDest(report.id, f)) && takedownAllowed(owner, f, new Set(accountFiles)),
  );
  const pending = accountFiles.filter((f) => !have.has(evidenceDest(report.id, f)));
  const capped = pending.slice(0, ACCOUNT_EVIDENCE_LIMIT);
  const account = await secure(admin, report, owner, capped, externals);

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
  await check(admin.from("posts").delete().eq("creator_id", owner));
  await check(admin.from("stories").delete().eq("user_id", owner));
  await check(admin.from("comments").delete().eq("user_id", owner));
  done.push("profile cleared, posts, stories and comments removed");

  // With the rows gone, the reported files come down now; the account's other files go to the
  // storage cleanup worker (it runs every 10 minutes and keeps a file another post still uses).
  const removed = await takeDownPublicFiles(admin, reportedFiles.safe);
  await queueFiles(admin, [...already, ...account.safe]);
  done.push(
    `${removed} reported files taken down, ${already.length + account.safe.length} account files copied to evidence and queued for deletion`,
  );
  done.push(...reportedFiles.problems, ...account.problems);
  if (pending.length > capped.length) {
    done.push(
      `${pending.length - capped.length} more account files LEFT PUBLIC (over the ${ACCOUNT_EVIDENCE_LIMIT}-file limit per run): repeat the suspension steps`,
    );
  }

  try {
    done.push(
      (await deps.removeFromDirectory(owner))
        ? "removed from the SokoSauti directory"
        : "SokoSauti directory removal NOT confirmed: repeat the suspension steps",
    );
  } catch (e) {
    console.error("[reports] directory removal failed", owner, e);
    done.push("SokoSauti directory removal FAILED: repeat the suspension steps");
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
  return done.join("; ");
}

/**
 * One moderator action on a report (see the top of this file). For a chat report, `user_id` names
 * the member to suspend and `message_id` the message to remove; both must belong to the chat.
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
  const { data, error } = await admin
    .from("content_reports")
    .select(
      "id,status,target_type,target_id,target_owner_id,reporter_id,reason,snapshot,evidence_paths,evidence_copies",
    )
    .eq("id", input.report_id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ReportError("This report no longer exists.");
  const report = data as StoredReport;
  // Checked before any side effect; record_report_action checks again.
  if (report.status === "dismissed") throw new ReportError(ACTION_ERRORS.report_dismissed!);
  const say = (action: string, detail: string | null = null, reference: string | null = null) =>
    record(admin, report.id, moderatorId, action, input.note, reference, detail);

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
        await check(admin.from("messages").delete().eq("id", messageId));
        return say("removed", `message ${messageId} removed`);
      }
      const owner = report.target_owner_id;
      const item = await currentItemFiles(admin, report);
      const files = Array.from(new Set([...item.paths, ...(report.evidence_paths ?? [])]));
      if (report.target_type === "profile" && report.target_id) {
        const { safe, problems } = await secure(admin, report, owner, files, item.urls);
        await check(
          admin
            .from("profiles")
            .update({ bio: null, avatar_url: null, cover_url: null })
            .eq("id", report.target_id),
        );
        const takenDown = await takeDownPublicFiles(admin, safe);
        let listing: string;
        try {
          listing = (await deps.removeFromDirectory(report.target_id))
            ? "SokoSauti listing taken down until the profile is complete again"
            : "SokoSauti listing removal NOT confirmed";
        } catch {
          listing = "SokoSauti listing removal FAILED";
        }
        return say(
          "removed",
          [
            `profile photos and bio cleared, ${takenDown} files taken down`,
            listing,
            ...problems,
          ].join("; "),
        );
      }
      const table = REMOVABLE[report.target_type];
      if (!table || !report.target_id) {
        throw new ReportError(
          "There is no single item to remove for this report. Suspend the account instead.",
        );
      }
      const { safe, problems } = await secure(admin, report, owner, files, item.urls);
      await check(admin.from(table).delete().eq("id", report.target_id));
      const takenDown = await takeDownPublicFiles(admin, safe);
      return say(
        "removed",
        [
          `${REPORT_TARGET_LABEL[report.target_type]} removed, ${takenDown} files taken down`,
          ...problems,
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
      const detail = await suspendAccount(admin, report, owner, moderatorId, deps, now);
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
      // The copies go first: if their deletion fails, nothing is dismissed and the moderator can
      // try again.
      const copies = report.evidence_copies ?? [];
      if (copies.length) {
        const { error: rmError } = await admin.storage.from(EVIDENCE_BUCKET).remove(copies);
        if (rmError) throw new ReportError("The evidence copies could not be deleted. Try again.");
      }
      await check(
        admin
          .from("content_reports")
          .update({ evidence_copies: [], snapshot: { redacted: true } })
          .eq("id", report.id),
      );
      return say("dismissed", "evidence copies and the copy of the item deleted");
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
