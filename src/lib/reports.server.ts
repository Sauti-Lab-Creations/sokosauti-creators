// In-app reports and their review. Server-only; every function takes the service-role client.
//
// submit: a signed-in user reports an item they can see. The row keeps a copy of the item
// (`snapshot`) and its storage paths (`evidence_paths`), so the record outlives the item, and
// queue_account_storage (migration 0017) keeps the files of an open or actioned child-safety report
// when the reported account is deleted.
//
// review: accounts with the admin or moderator role list reports and act on them at
// /admin/reports: remove the item, suspend the account (Auth ban, account_suspensions row, its
// posts, stories and comments removed; files stay as evidence), record a report to the
// authorities, or dismiss.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  REPORT_TARGET_LABEL,
  SAFETY_EMAIL,
  type ReportReason,
  type ReportTarget,
} from "@/lib/reports";

/** Reports one account may send in an hour. */
export const REPORTS_PER_HOUR = 10;
/** Messages copied from a reported chat, newest first. */
export const CONVERSATION_SNAPSHOT_MESSAGES = 50;
/** Long enough to be permanent: Supabase Auth has no "forever". */
export const SUSPENSION_BAN = "876000h";

/** A refusal the reporter or moderator should read as given. */
export class ReportError extends Error {}

type Row = Record<string, unknown>;

export interface ResolvedTarget {
  ownerId: string | null;
  snapshot: Row;
  evidencePaths: string[];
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

function paths(values: unknown[]): string[] {
  return Array.from(new Set(values.map(storagePath).filter((p): p is string => !!p)));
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
 * Finds the reported item and what to keep of it. Refuses an item that is gone, a chat or message
 * the reporter is not part of, and the reporter's own item.
 */
export async function resolveReportTarget(
  admin: SupabaseClient,
  reporterId: string,
  type: ReportTarget,
  id: string | null,
): Promise<ResolvedTarget> {
  if (type === "other") return { ownerId: null, snapshot: {}, evidencePaths: [] };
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
      resolved = {
        ownerId: (p.creator_id as string) ?? null,
        snapshot: p,
        evidencePaths: paths([
          p.cover_url,
          p.media_url,
          p.trailer_url,
          ...((p.slides as unknown[]) ?? []),
        ]),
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
      resolved = { ownerId: (c.user_id as string) ?? null, snapshot: c, evidencePaths: [] };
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
      resolved = { ownerId: (m.sender_id as string) ?? null, snapshot: m, evidencePaths: [] };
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
      resolved = {
        // A one-to-one chat is about the other person; a group chat is about no one in particular.
        ownerId: !c.is_group && others.length === 1 ? others[0]! : null,
        snapshot: { conversation: c, participants: memberIds, messages: messages.data ?? [] },
        evidencePaths: [],
      };
      break;
    }
    default:
      throw new ReportError("Choose what you are reporting.");
  }

  if (resolved.ownerId === reporterId && type !== "conversation") {
    throw new ReportError(`You can't report your own ${REPORT_TARGET_LABEL[type]}.`);
  }
  return resolved;
}

export interface ReportInput {
  target_type: ReportTarget;
  target_id: string | null;
  reason: ReportReason;
  details: string | null;
}

export type SubmitResult = { id: string; duplicate: false } | { id: null; duplicate: true };

/** Checks, rate-limits and stores a report. Notifying the safety inbox is the caller's. */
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
  if ((count ?? 0) >= REPORTS_PER_HOUR) {
    throw new ReportError(
      `You've sent a lot of reports in the last hour. Please try again later, or email ${SAFETY_EMAIL}.`,
    );
  }

  const target = await resolveReportTarget(admin, reporterId, input.target_type, input.target_id);
  const details = input.details?.trim() || null;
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
  if (error) {
    // content_reports_open_once_idx: the same person already has this open report.
    if ((error as { code?: string }).code === "23505") return { id: null, duplicate: true };
    throw error;
  }
  return { id: (data as Row).id as string, duplicate: false };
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

export const REVIEW_ACTIONS = ["remove", "suspend", "report_to_authorities", "dismiss"] as const;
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

/**
 * One moderator action on a report. remove deletes the reported row (its files stay). suspend bans
 * the reported account's sign-in, records the suspension and deletes the account's posts, stories
 * and comments (their files stay). report_to_authorities records the reference the authority gave.
 * dismiss closes the report. Each one records who acted, when, and the note.
 */
export async function actOnReport(
  admin: SupabaseClient,
  moderatorId: string,
  input: {
    report_id: string;
    action: ReviewAction;
    note: string | null;
    authority_reference: string | null;
  },
  now: Date = new Date(),
): Promise<{ status: string; action_taken: string }> {
  const { data, error } = await admin
    .from("content_reports")
    .select("id,target_type,target_id,target_owner_id,reason")
    .eq("id", input.report_id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ReportError("This report no longer exists.");
  const report = data as {
    target_type: ReportTarget;
    target_id: string | null;
    target_owner_id: string | null;
    reason: string;
  };

  let status = "actioned";
  let actionTaken: string;
  let authorityReference: string | null | undefined;

  switch (input.action) {
    case "remove": {
      const table = REMOVABLE[report.target_type];
      if (!table || !report.target_id) {
        throw new ReportError(
          "There is no single item to remove for this report. Suspend the account instead.",
        );
      }
      await check(admin.from(table).delete().eq("id", report.target_id));
      actionTaken = "removed";
      break;
    }
    case "suspend": {
      const owner = report.target_owner_id;
      if (!owner) throw new ReportError("This report is not about one account.");
      if (owner === moderatorId) throw new ReportError("You can't suspend your own account.");
      const { error: banError } = await admin.auth.admin.updateUserById(owner, {
        ban_duration: SUSPENSION_BAN,
      });
      // A deleted account cannot sign in anyway; anything else stops the suspension here.
      if (banError && !/not.?found/i.test(banError.message)) throw banError;
      await check(
        admin.from("account_suspensions").upsert(
          {
            user_id: owner,
            report_id: input.report_id,
            reason: `Report ${input.report_id}: ${report.reason}`,
            suspended_by: moderatorId,
            created_at: now.toISOString(),
          },
          { onConflict: "user_id" },
        ),
      );
      await check(admin.from("posts").delete().eq("creator_id", owner));
      await check(admin.from("stories").delete().eq("user_id", owner));
      await check(admin.from("comments").delete().eq("user_id", owner));
      actionTaken = "suspended";
      break;
    }
    case "report_to_authorities": {
      const ref = input.authority_reference?.trim();
      if (!ref) throw new ReportError("Add the reference number the authority gave you.");
      authorityReference = ref.slice(0, 200);
      actionTaken = "reported_to_authorities";
      break;
    }
    case "dismiss":
      status = "dismissed";
      actionTaken = "dismissed";
      break;
    default:
      throw new ReportError("Unknown action.");
  }

  const update: Row = {
    status,
    action_taken: actionTaken,
    reviewed_by: moderatorId,
    reviewed_at: now.toISOString(),
  };
  const note = input.note?.trim();
  if (note) update.admin_note = note.slice(0, 2000);
  if (authorityReference !== undefined) update.authority_reference = authorityReference;
  await check(admin.from("content_reports").update(update).eq("id", input.report_id));
  return { status, action_taken: actionTaken };
}
