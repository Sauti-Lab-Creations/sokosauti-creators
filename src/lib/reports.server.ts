// In-app reports and their review. Server-only; every function takes the service-role client.
//
// submit: a signed-in user reports an item they can see. The row keeps a copy of the item and of
// the reported account's identity (`snapshot`), the item's public file paths (`evidence_paths`),
// and private copies of those files in the safety-evidence bucket (`evidence_copies`, migration
// 0018), which the reported user cannot reach. A report of the same item and reason that is still
// open gets the new note added instead of a second row.
//
// review: accounts with the admin or moderator role list reports and act on them at
// /admin/reports, through actOnReport:
// - remove: deletes the reported post, comment, message or story (or clears a reported profile's
//   photos and bio) and takes its files out of the public bucket at once;
// - suspend: bans sign-in and ends sessions, copies the account's post and story files into
//   evidence, clears the profile, records the suspension (the 0018 triggers then refuse the
//   account's new posts, stories, comments, messages and profile edits), deletes its posts,
//   stories and comments, queues its public files for deletion, takes it out of the SokoSauti
//   directory and stops its Premium billing;
// - report_to_authorities: records the reference the authority gave;
// - escalate: makes the report a child-safety report;
// - dismiss: closes an open report and deletes its private copies.
// record_report_action (0018) writes each action atomically and keeps the history.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  REPORT_TARGET_LABEL,
  SAFETY_EMAIL,
  type ReportReason,
  type ReportTarget,
} from "@/lib/reports";

/** Reports one account may send in an hour (content_reports_rate_limit in 0018 enforces it). */
export const REPORTS_PER_HOUR = 10;
/** Messages copied from a reported chat, newest first. */
export const CONVERSATION_SNAPSHOT_MESSAGES = 50;
/** Long enough to be permanent: Supabase Auth has no "forever". */
export const SUSPENSION_BAN = "876000h";
/** Public bucket of the app's media, and the private bucket of report evidence. */
export const PUBLIC_BUCKET = "creator-media";
export const EVIDENCE_BUCKET = "safety-evidence";
/** Most files a suspension copies from the account's posts and stories. */
export const SUSPENSION_EVIDENCE_LIMIT = 200;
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
 * Who the reported account is, kept with the report so it survives the account's deletion:
 * handle, name, join date and sign-in email.
 */
async function ownerIdentity(admin: SupabaseClient, ownerId: string): Promise<Row> {
  const [{ data: profile }, user] = await Promise.all([
    admin.from("profiles").select("handle,display_name,created_at").eq("id", ownerId).maybeSingle(),
    admin.auth.admin.getUserById(ownerId).catch(() => ({ data: { user: null } })),
  ]);
  const p = (profile ?? {}) as Row;
  const u = (user as { data?: { user?: { email?: string | null; created_at?: string } | null } })
    .data?.user;
  return {
    id: ownerId,
    handle: p.handle ?? null,
    display_name: p.display_name ?? null,
    joined_at: (p.created_at as string | undefined) ?? u?.created_at ?? null,
    email: u?.email ?? null,
  };
}

/**
 * Finds the reported item and what to keep of it. Refuses an item that is gone, a chat or message
 * the reporter is not part of, and the reporter's own item.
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
      const memberIds = ((members.data ?? []) as Row[]).map((r) => r.user_id as string);
      const others = memberIds.filter((m) => m !== reporterId);
      const c = conv.data as Row;
      const { data: people } = memberIds.length
        ? await admin.from("profiles").select("id,handle,display_name").in("id", memberIds)
        : { data: [] as Row[] };
      resolved = {
        // A one-to-one chat is about the other person. In a group the moderator picks the sender.
        ownerId: !c.is_group && others.length === 1 ? others[0]! : null,
        snapshot: {
          conversation: c,
          participants: memberIds,
          people: people ?? [],
          messages: messages.data ?? [],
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
    resolved.snapshot = {
      ...resolved.snapshot,
      owner: await ownerIdentity(admin, resolved.ownerId),
    };
  }
  return resolved;
}

function baseName(path: string): string {
  const name = path.split("/").pop() || "file";
  return name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
}

/**
 * Copies files into the private evidence bucket under reports/<report id>/<prefix>. Returns the
 * private paths it made and the sources it could not copy. Never throws: a report is kept even
 * when a copy fails, and the failures are recorded with it.
 */
export async function copyEvidence(
  admin: SupabaseClient,
  reportId: string,
  sources: { paths: string[]; urls?: string[] },
  prefix = "",
): Promise<{ copies: string[]; failed: string[] }> {
  const copies: string[] = [];
  const failed: string[] = [];
  let n = 0;
  for (const path of sources.paths) {
    const dest = `reports/${reportId}/${prefix}${n++}-${baseName(path)}`;
    try {
      const { error } = await admin.storage
        .from(PUBLIC_BUCKET)
        .copy(path, dest, { destinationBucket: EVIDENCE_BUCKET });
      if (error) throw error;
      copies.push(dest);
    } catch (e) {
      console.warn("[reports] evidence copy failed", reportId, path, String(e));
      failed.push(path);
    }
  }
  for (const url of sources.urls ?? []) {
    const i = n++;
    try {
      const dest = `reports/${reportId}/${prefix}${i}-${baseName(new URL(url).pathname)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const declared = Number(res.headers.get("content-length") ?? "0");
      if (declared > MAX_EXTERNAL_EVIDENCE_BYTES) throw new Error("too large");
      const body = await res.arrayBuffer();
      if (body.byteLength > MAX_EXTERNAL_EVIDENCE_BYTES) throw new Error("too large");
      const { error } = await admin.storage.from(EVIDENCE_BUCKET).upload(dest, body, {
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
        upsert: true,
      });
      if (error) throw error;
      copies.push(dest);
    } catch (e) {
      console.warn("[reports] external evidence copy failed", reportId, url, String(e));
      failed.push(url);
    }
  }
  return { copies, failed };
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
  await admin.from("storage_cleanup_queue").upsert(
    free.map((path) => ({ bucket_id: PUBLIC_BUCKET, path })),
    { onConflict: "bucket_id,path", ignoreDuplicates: true },
  );
  return 0;
}

export interface ReportInput {
  target_type: ReportTarget;
  target_id: string | null;
  reason: ReportReason;
  details: string | null;
}

export type SubmitResult =
  | { id: string; duplicate: false }
  | { id: string | null; duplicate: true; noteAdded: boolean };

function rateLimited(): ReportError {
  return new ReportError(
    `You've sent a lot of reports in the last hour. Please try again later, or email ${SAFETY_EMAIL}.`,
  );
}

/**
 * Checks, rate-limits and stores a report, then copies its files into private evidence storage.
 * Notifying the safety inbox is the caller's (only for a new report).
 */
export async function submitReport(
  admin: SupabaseClient,
  reporterId: string,
  input: ReportInput,
  now: Date = new Date(),
): Promise<SubmitResult> {
  const hourAgo = new Date(now.getTime() - 60 * 60_000).toISOString();
  const { count, error: countError } = await admin
    .from("content_reports")
    .select("id", { count: "exact", head: true })
    .eq("reporter_id", reporterId)
    .gte("created_at", hourAgo);
  if (countError) throw countError;
  if ((count ?? 0) >= REPORTS_PER_HOUR) throw rateLimited();

  const target = await resolveReportTarget(admin, reporterId, input.target_type, input.target_id);
  const details = input.details?.trim() || null;
  const targetId = input.target_type === "other" ? null : input.target_id;
  const { data, error } = await admin
    .from("content_reports")
    .insert({
      reporter_id: reporterId,
      target_type: input.target_type,
      target_id: targetId,
      target_owner_id: target.ownerId,
      reason: input.reason,
      details,
      snapshot: target.snapshot,
      evidence_paths: target.evidencePaths,
    })
    .select("id")
    .single();
  if (error) {
    const e = error as { code?: string; message?: string };
    if (e.message?.includes("report_rate_limited")) throw rateLimited();
    // content_reports_open_once_idx: the same person already has this report open. Add the new
    // note and the item as it is now to that report.
    if (e.code === "23505")
      return addToOpenReport(admin, reporterId, input, targetId, details, target);
    throw error;
  }
  const id = (data as Row).id as string;

  const { copies, failed } = await copyEvidence(admin, id, {
    paths: target.evidencePaths,
    urls: target.externalUrls,
  });
  if (copies.length || failed.length) {
    const { error: copyError } = await admin
      .from("content_reports")
      .update({
        evidence_copies: copies,
        snapshot: failed.length
          ? { ...target.snapshot, evidence_not_copied: failed }
          : target.snapshot,
      })
      .eq("id", id);
    if (copyError) console.error("[reports] evidence copies not recorded", id, copyError.message);
  }
  return { id, duplicate: false };
}

async function addToOpenReport(
  admin: SupabaseClient,
  reporterId: string,
  input: ReportInput,
  targetId: string | null,
  details: string | null,
  target: ResolvedTarget,
): Promise<SubmitResult> {
  const { data: open } = await admin
    .from("content_reports")
    .select("id,details")
    .eq("reporter_id", reporterId)
    .eq("target_type", input.target_type)
    .eq("target_id", targetId as string)
    .eq("reason", input.reason)
    .eq("status", "open")
    .maybeSingle();
  if (!open) return { id: null, duplicate: true, noteAdded: false };
  const existing = open as { id: string; details: string | null };
  const update: Row = { snapshot: target.snapshot };
  let noteAdded = false;
  if (details && !(existing.details ?? "").includes(details)) {
    update.details = (existing.details ? `${existing.details}\n---\n${details}` : details).slice(
      0,
      1000,
    );
    noteAdded = true;
  }
  const { error } = await admin.from("content_reports").update(update).eq("id", existing.id);
  if (error) throw error;
  return { id: existing.id, duplicate: true, noteAdded };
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
  const { data: existing } = await admin
    .from("account_suspensions")
    .select("user_id")
    .eq("user_id", owner)
    .maybeSingle();

  const { error: banError } = await admin.auth.admin.updateUserById(owner, {
    ban_duration: SUSPENSION_BAN,
  });
  // A deleted account cannot sign in anyway; anything else stops the suspension here.
  if (banError && !/not.?found/i.test(banError.message)) throw banError;
  const { error: sessionError } = await admin.rpc("revoke_user_sessions", { _user_id: owner });
  if (sessionError) throw sessionError;
  done.push("sign-in banned, sessions ended");

  // Evidence first: the account's post and story files, before their rows go.
  const [{ data: posts }, { data: stories }] = await Promise.all([
    admin
      .from("posts")
      .select("cover_url,media_url,trailer_url,slides")
      .eq("creator_id", owner)
      .limit(SUSPENSION_EVIDENCE_LIMIT),
    admin.from("stories").select("media_url").eq("user_id", owner).limit(SUSPENSION_EVIDENCE_LIMIT),
  ]);
  const accountFiles = paths(
    [
      ...((posts ?? []) as Row[]).flatMap((p) => [
        p.cover_url,
        p.media_url,
        p.trailer_url,
        ...((p.slides as unknown[]) ?? []),
      ]),
      ...((stories ?? []) as Row[]).map((s) => s.media_url),
    ].filter((f) => !(report.evidence_paths ?? []).includes(storagePath(f) ?? "")),
  ).slice(0, SUSPENSION_EVIDENCE_LIMIT);
  if (accountFiles.length) {
    const { copies, failed } = await copyEvidence(
      admin,
      report.id,
      { paths: accountFiles },
      "account-",
    );
    if (copies.length) {
      await check(
        admin
          .from("content_reports")
          .update({ evidence_copies: [...(report.evidence_copies ?? []), ...copies] })
          .eq("id", report.id),
      );
    }
    done.push(
      `${copies.length} account files copied to evidence${failed.length ? `, ${failed.length} not copied` : ""}`,
    );
  }

  if (!existing) {
    // The profile is cleared before the suspension row exists: reject_suspended_profile_edit
    // (0018) refuses profile edits of a suspended account, ours included.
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
    await check(
      admin.from("account_suspensions").upsert(
        {
          user_id: owner,
          report_id: report.id,
          reason: `Report ${report.id}: ${report.reason}`,
          suspended_by: moderatorId,
          created_at: now.toISOString(),
        },
        { onConflict: "user_id" },
      ),
    );
  }
  await check(admin.from("posts").delete().eq("creator_id", owner));
  await check(admin.from("stories").delete().eq("user_id", owner));
  await check(admin.from("comments").delete().eq("user_id", owner));
  done.push("profile cleared, posts, stories and comments removed");

  const removed = await takeDownPublicFiles(admin, report.evidence_paths ?? []);
  const { data: queued, error: queueError } = await admin.rpc("queue_suspended_account_storage", {
    _user_id: owner,
  });
  if (queueError) throw queueError;
  const queuedCount =
    (queued as { storage_objects_queued?: number } | null)?.storage_objects_queued ?? 0;
  done.push(
    `${removed} reported files taken down, ${queuedCount} account files queued for deletion`,
  );

  try {
    done.push(
      (await deps.removeFromDirectory(owner))
        ? "removed from the SokoSauti directory"
        : "directory removal NOT confirmed",
    );
  } catch (e) {
    console.error("[reports] directory removal failed", owner, e);
    done.push("directory removal FAILED");
  }
  try {
    const billing = await deps.stopBilling(owner);
    done.push(
      billing.ok
        ? `billing stopped (${billing.subscriptions} subscriptions)`
        : `billing NOT stopped: ${billing.reason ?? "unknown"}`,
    );
  } catch (e) {
    console.error("[reports] billing stop failed", owner, e);
    done.push("billing stop FAILED");
  }
  return done.join("; ");
}

/**
 * One moderator action on a report (see the top of this file). For a chat report, `user_id` names
 * the participant to suspend and `message_id` the message to remove; both must belong to the chat.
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
  const say = (action: string, detail: string | null = null, reference: string | null = null) =>
    record(admin, report.id, moderatorId, action, input.note, reference, detail);

  switch (input.action) {
    case "remove": {
      if (report.target_type === "conversation") {
        const messageId = input.message_id;
        if (!messageId) throw new ReportError("Choose the message to remove.");
        const { data: msg } = await admin
          .from("messages")
          .select("id,conversation_id")
          .eq("id", messageId)
          .maybeSingle();
        if (!msg || (msg as Row).conversation_id !== report.target_id) {
          throw new ReportError("That message is not in the reported chat.");
        }
        await check(admin.from("messages").delete().eq("id", messageId));
        return say("removed", `message ${messageId} removed`);
      }
      if (report.target_type === "profile" && report.target_id) {
        await check(
          admin
            .from("profiles")
            .update({ bio: null, avatar_url: null, cover_url: null })
            .eq("id", report.target_id),
        );
        const removed = await takeDownPublicFiles(admin, report.evidence_paths ?? []);
        return say("removed", `profile photos and bio cleared, ${removed} files taken down`);
      }
      const table = REMOVABLE[report.target_type];
      if (!table || !report.target_id) {
        throw new ReportError(
          "There is no single item to remove for this report. Suspend the account instead.",
        );
      }
      await check(admin.from(table).delete().eq("id", report.target_id));
      const removed = await takeDownPublicFiles(admin, report.evidence_paths ?? []);
      return say(
        "removed",
        `${REPORT_TARGET_LABEL[report.target_type]} removed, ${removed} files taken down`,
      );
    }
    case "suspend": {
      let owner = report.target_owner_id;
      if (report.target_type === "conversation" && input.user_id) {
        const members = ((report.snapshot?.participants as string[] | undefined) ?? []).filter(
          (m) => m !== report.reporter_id,
        );
        if (!members.includes(input.user_id)) {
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
      if (report.reason === "child_safety") {
        throw new ReportError("This is already a child safety report.");
      }
      return say("escalated", `reason was ${report.reason}`);
    }
    case "dismiss": {
      const result = await say("dismissed");
      // A dismissed report keeps no copies of the files.
      const copies = report.evidence_copies ?? [];
      if (copies.length) {
        const { error: rmError } = await admin.storage.from(EVIDENCE_BUCKET).remove(copies);
        if (rmError)
          console.error("[reports] evidence copies not deleted", report.id, rmError.message);
        else
          await admin.from("content_reports").update({ evidence_copies: [] }).eq("id", report.id);
      }
      return result;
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
