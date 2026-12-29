import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  REPORT_DETAILS_MAX,
  REPORT_REASON_IDS,
  REPORT_TARGET_LABEL,
  REPORT_TARGETS,
  SAFETY_EMAIL,
  reportReasonLabel,
  type ReportTarget,
} from "@/lib/reports";
import { UserFacingError } from "@/lib/userFacingError";

const SubmitSchema = z
  .object({
    target_type: z.enum(REPORT_TARGETS),
    target_id: z.string().uuid().nullable().optional().default(null),
    reason: z.enum(REPORT_REASON_IDS),
    details: z.string().max(REPORT_DETAILS_MAX).nullable().optional().default(null),
  })
  .refine((d) => (d.target_type === "other") === (d.target_id === null), {
    message: "Choose what you are reporting.",
  });

/** Emails the safety inbox about a report, or about a note added to one. Never throws. */
async function notifySafetyInbox(
  admin: SupabaseClient,
  reportId: string,
  data: { target_type: ReportTarget; reason: string; details: string | null },
  key: string,
  added: boolean,
) {
  try {
    const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
    const { SAFETY_REPORTS_INBOX } = await import("@/lib/email-templates/safety-report");
    const sent = await enqueueAppEmail({
      templateName: "safety-report",
      recipientEmail: SAFETY_REPORTS_INBOX,
      idempotencyKey: key,
      fromName: "SokoSauti Safety",
      fromLocalPart: "safety",
      templateData: {
        urgent: data.reason === "child_safety",
        reason: reportReasonLabel(data.reason),
        target: REPORT_TARGET_LABEL[data.target_type].replace(/^./, (c) => c.toUpperCase()),
        // The reporter is named only on the review page, which drops the name if they delete
        // their account; the email never names them.
        reporter: added ? "The same person, with a new note" : "A signed-in user",
        details: data.details?.trim() || undefined,
        reportedAt: new Date().toUTCString(),
        reviewUrl: `https://creators.sokosauti.com/admin/reports?report=${reportId}`,
      },
    });
    if (sent.ok && !added) {
      await admin
        .from("content_reports" as never)
        .update({ notified_at: new Date().toISOString() } as never)
        .eq("id", reportId);
    } else if (!sent.ok) {
      console.warn("[reports] safety email not sent", reportId, sent.reason);
    }
  } catch (e) {
    console.error("[reports] safety email failed", reportId, e);
  }
}

/**
 * Sends an in-app report: stored, emailed to the safety inbox, then its files copied into private
 * evidence storage. A failed email or copy never fails the report; the review page lists every
 * report and what could not be copied. A note added to an open report is emailed too.
 */
export const submitReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SubmitSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as SupabaseClient;
    const reports = await import("@/lib/reports.server");
    let result: Awaited<ReturnType<typeof reports.submitReport>>;
    try {
      result = await reports.submitReport(admin, userId, data);
    } catch (e) {
      // A ReportError is our own sentence (a UserFacingError): it reaches the sheet as written.
      if (e instanceof reports.ReportError) throw e;
      console.error("[reports] submit failed", e);
      throw new UserFacingError(
        `Couldn't send your report. Please try again, or email ${SAFETY_EMAIL}.`,
        "unavailable",
      );
    }
    if (result.duplicate) {
      if (result.noteAdded) {
        // One "new note" email per report an hour at most; the review page has every note.
        await notifySafetyInbox(
          admin,
          result.id,
          data,
          `safety-report-${result.id}-note-${Math.floor(Date.now() / 3_600_000)}`,
          true,
        );
      }
      return {
        ok: true,
        duplicate: true,
        noteAdded: result.noteAdded,
        noteDropped: !!result.noteDropped,
      };
    }
    await notifySafetyInbox(admin, result.id, data, `safety-report-${result.id}`, false);
    try {
      await reports.storeReportEvidence(admin, result.id, result.target);
    } catch (e) {
      console.error("[reports] evidence copy failed", result.id, e);
    }
    return { ok: true, duplicate: false, noteAdded: false, noteDropped: false };
  });

export type ReviewPerson = { id: string; handle: string | null; display_name: string | null };

export type ReviewReport = {
  id: string;
  created_at: string;
  status: "open" | "actioned" | "dismissed";
  reason: string;
  reason_label: string;
  target_type: ReportTarget;
  target_id: string | null;
  details: string | null;
  snapshot: { [key: string]: Json | undefined };
  /** Private copies the report holds; links come from reportEvidence when the moderator asks. */
  evidence_count: number;
  evidence_not_copied: number;
  /** Files a takedown still owes (still public, or not yet copied): repeat the last action. */
  pending_count: number;
  /** Content was taken down for it (takedown_started_at), so it can no longer be dismissed. */
  takedown_started: boolean;
  action_taken: string | null;
  admin_note: string | null;
  authority_reference: string | null;
  reviewed_at: string | null;
  history: Json[];
  notified: boolean;
  reporter: { id: string; handle: string | null } | null;
  owner: (ReviewPerson & { suspended: boolean }) | null;
  /** A reported chat's members other than the reporter, for choosing whom to suspend. */
  members: Array<ReviewPerson & { suspended: boolean }>;
};

async function requireModerator(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { isModerator } = await import("@/lib/reports.server");
  if (!(await isModerator(supabaseAdmin, userId))) {
    throw new UserFacingError("This page is for the SokoSauti team.", "forbidden");
  }
  return supabaseAdmin;
}

const REVIEW_COLUMNS =
  "id,created_at,status,reason,target_type,target_id,target_owner_id,reporter_id,details,snapshot,evidence_copies,pending_files,takedown_started_at,action_taken,admin_note,authority_reference,reviewed_at,notified_at,history";

type StoredReport = {
  id: string;
  created_at: string;
  status: ReviewReport["status"];
  reason: string;
  target_type: ReportTarget;
  target_id: string | null;
  target_owner_id: string | null;
  reporter_id: string | null;
  details: string | null;
  snapshot: ReviewReport["snapshot"] | null;
  evidence_copies: string[] | null;
  pending_files: string[] | null;
  takedown_started_at: string | null;
  action_taken: string | null;
  admin_note: string | null;
  authority_reference: string | null;
  reviewed_at: string | null;
  notified_at: string | null;
  history: Json[] | null;
};

/**
 * The review queue for moderators. "open": every open child-safety report (none is ever cut off),
 * the newest 200 other open reports, and reports acted on in the last 24 hours, so a case stays in
 * view between its steps. "all": every child-safety report and the newest 200 others. A report
 * named by `report` (the safety email's link) is always included.
 */
export const listReportsForReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        status: z.enum(["open", "all"]).optional().default("open"),
        report: z.string().uuid().optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<ReviewReport[]> => {
    const admin = await requireModerator(context.userId);
    const { ID_BATCH, suspendedIdsStrict } = await import("@/lib/reports.server");
    const table = () => admin.from("content_reports" as never).select(REVIEW_COLUMNS);
    const dayAgo = new Date(Date.now() - 24 * 60 * 60_000).toISOString();

    let childSafety = table()
      .eq("reason", "child_safety")
      .order("created_at", { ascending: false });
    let others = table()
      .neq("reason", "child_safety")
      .order("created_at", { ascending: false })
      .limit(200);
    if (data.status === "open") {
      childSafety = childSafety.or(`status.eq.open,reviewed_at.gte.${dayAgo}`);
      others = others.or(`status.eq.open,reviewed_at.gte.${dayAgo}`);
    }
    const [cs, rest, focused] = await Promise.all([
      childSafety.limit(1000),
      others,
      data.report
        ? table().eq("id", data.report).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    for (const r of [cs, rest, focused]) {
      if (r.error) {
        console.error("[reports] review list read failed", r.error);
        throw new Error("review list read failed");
      }
    }
    const seen = new Set<string>();
    const list = [
      ...((cs.data ?? []) as StoredReport[]),
      ...((rest.data ?? []) as StoredReport[]),
      ...(focused.data ? [focused.data as StoredReport] : []),
    ].filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));

    const memberIdsOf = (r: StoredReport) =>
      r.target_type === "conversation"
        ? ((r.snapshot?.participants as string[] | undefined) ?? []).filter(
            (m) => m !== r.reporter_id,
          )
        : [];
    const ids = list
      .flatMap((r) => [r.reporter_id, r.target_owner_id, ...memberIdsOf(r)])
      .filter((v): v is string => !!v);
    const unique = Array.from(new Set(ids));
    // In batches: a long `in.(...)` list makes the request URL too long for the gateway.
    const loadPeople = async () => {
      const people: ReviewPerson[] = [];
      for (let i = 0; i < unique.length; i += ID_BATCH) {
        const { data: batch, error } = await admin
          .from("profiles")
          .select("id,handle,display_name")
          .in("id", unique.slice(i, i + ID_BATCH));
        if (error) {
          console.error("[reports] review people read failed", error);
          throw new Error("review people read failed");
        }
        people.push(...((batch ?? []) as ReviewPerson[]));
      }
      return people;
    };
    const [profiles, suspended] = await Promise.all([
      loadPeople(),
      // Strict: a moderator must never see a suspended account as not suspended.
      suspendedIdsStrict(admin, unique),
    ]);
    const byId = new Map(profiles.map((p) => [p.id, p]));
    // A deleted account's handle and name come from the copies kept with the report.
    const person = (id: string, r: StoredReport): ReviewPerson & { suspended: boolean } => {
      type Kept = { id?: string; handle?: string; display_name?: string };
      const snap = r.snapshot ?? {};
      const fromKept = [
        snap.owner as Kept | undefined,
        ...((snap.identities as Kept[] | undefined) ?? []),
        ...((snap.people as Kept[] | undefined) ?? []),
      ].find((k) => k?.id === id);
      const live = byId.get(id);
      return {
        id,
        handle: live?.handle ?? fromKept?.handle ?? null,
        display_name: live?.display_name ?? fromKept?.display_name ?? null,
        suspended: suspended.has(id),
      };
    };

    const out: ReviewReport[] = list.map((r) => ({
      id: r.id,
      created_at: r.created_at,
      status: r.status,
      reason: r.reason,
      reason_label: reportReasonLabel(r.reason),
      target_type: r.target_type,
      target_id: r.target_id,
      details: r.details,
      snapshot: r.snapshot ?? {},
      evidence_count: (r.evidence_copies ?? []).length,
      evidence_not_copied: Array.isArray(r.snapshot?.evidence_not_copied)
        ? (r.snapshot!.evidence_not_copied as Json[]).length
        : 0,
      pending_count: (r.pending_files ?? []).length,
      takedown_started: !!r.takedown_started_at,
      action_taken: r.action_taken,
      admin_note: r.admin_note,
      authority_reference: r.authority_reference,
      reviewed_at: r.reviewed_at,
      history: r.history ?? [],
      notified: !!r.notified_at,
      reporter: r.reporter_id
        ? { id: r.reporter_id, handle: byId.get(r.reporter_id)?.handle ?? null }
        : null,
      owner: r.target_owner_id ? person(r.target_owner_id, r) : null,
      members: memberIdsOf(r).map((m) => person(m, r)),
    }));
    // Open child-safety reports first; otherwise newest first.
    const rank = (r: ReviewReport) => (r.status === "open" && r.reason === "child_safety" ? 0 : 1);
    return out.sort((a, b) => rank(a) - rank(b) || b.created_at.localeCompare(a.created_at));
  });

/** One moderator action on a report (see actOnReport in src/lib/reports.server.ts). */
export const reviewReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        report_id: z.string().uuid(),
        action: z.enum(["remove", "suspend", "report_to_authorities", "escalate", "dismiss"]),
        note: z.string().max(2000).nullable().optional().default(null),
        authority_reference: z.string().max(200).nullable().optional().default(null),
        user_id: z.string().uuid().nullable().optional().default(null),
        message_id: z.string().uuid().nullable().optional().default(null),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const admin = await requireModerator(context.userId);
    const reports = await import("@/lib/reports.server");
    try {
      return await reports.actOnReport(admin, context.userId, data);
    } catch (e) {
      // A ReportError is our own sentence (a UserFacingError): it reaches the sheet as written.
      if (e instanceof reports.ReportError) throw e;
      console.error("[reports] review action failed", data.report_id, data.action, e);
      throw new UserFacingError(
        "That action failed part way. Check the report's history, then try again: each step is safe to repeat.",
        "unavailable",
      );
    }
  });

/** Fresh 5-minute links to one report's private evidence copies, for the moderator page. */
export const reportEvidence = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ report_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<string[]> => {
    const admin = await requireModerator(context.userId);
    const { evidenceLinks } = await import("@/lib/reports.server");
    const { data: row, error } = await admin
      .from("content_reports" as never)
      .select("evidence_copies")
      .eq("id", data.report_id)
      .maybeSingle();
    if (error) {
      console.error("[reports] evidence read failed", data.report_id, error);
      throw new Error("evidence read failed");
    }
    const copies = ((row as { evidence_copies?: string[] } | null)?.evidence_copies ??
      []) as string[];
    return evidenceLinks(admin as unknown as SupabaseClient, copies);
  });
