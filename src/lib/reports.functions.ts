import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import {
  REPORT_DETAILS_MAX,
  REPORT_REASON_IDS,
  REPORT_TARGET_LABEL,
  REPORT_TARGETS,
  SAFETY_EMAIL,
  reportReasonLabel,
  type ReportTarget,
} from "@/lib/reports";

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

/**
 * Sends an in-app report: stored first, then emailed to the safety inbox. A failed email never
 * fails the report; the review page lists every report either way.
 */
export const submitReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SubmitSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const reports = await import("@/lib/reports.server");
    let result: Awaited<ReturnType<typeof reports.submitReport>>;
    try {
      result = await reports.submitReport(supabaseAdmin, userId, data);
    } catch (e) {
      if (e instanceof reports.ReportError) throw new Error(e.message);
      console.error("[reports] submit failed", e);
      throw new Error(`Couldn't send your report. Please try again, or email ${SAFETY_EMAIL}.`);
    }
    if (result.duplicate) return { ok: true, duplicate: true };

    try {
      const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
      const { SAFETY_REPORTS_INBOX } = await import("@/lib/email-templates/safety-report");
      const { data: me } = await supabaseAdmin
        .from("profiles")
        .select("handle")
        .eq("id", userId)
        .maybeSingle();
      const target = data.target_type as ReportTarget;
      const sent = await enqueueAppEmail({
        templateName: "safety-report",
        recipientEmail: SAFETY_REPORTS_INBOX,
        idempotencyKey: `safety-report-${result.id}`,
        fromName: "SokoSauti Safety",
        fromLocalPart: "safety",
        templateData: {
          urgent: data.reason === "child_safety",
          reason: reportReasonLabel(data.reason),
          target: REPORT_TARGET_LABEL[target].replace(/^./, (c) => c.toUpperCase()),
          reporter: me?.handle ? `@${me.handle}` : "A signed-in user",
          details: data.details?.trim() || undefined,
          reportedAt: new Date().toUTCString(),
          reviewUrl: `https://creators.sokosauti.com/admin/reports?report=${result.id}`,
        },
      });
      if (sent.ok) {
        await supabaseAdmin
          .from("content_reports" as never)
          .update({ notified_at: new Date().toISOString() } as never)
          .eq("id", result.id);
      } else {
        console.warn("[reports] safety email not sent", result.id, sent.reason);
      }
    } catch (e) {
      console.error("[reports] safety email failed", result.id, e);
    }
    return { ok: true, duplicate: false };
  });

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
  evidence_urls: string[];
  action_taken: string | null;
  admin_note: string | null;
  authority_reference: string | null;
  reviewed_at: string | null;
  notified: boolean;
  reporter: { id: string; handle: string | null } | null;
  owner: {
    id: string;
    handle: string | null;
    display_name: string | null;
    suspended: boolean;
  } | null;
};

async function requireModerator(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { isModerator } = await import("@/lib/reports.server");
  if (!(await isModerator(supabaseAdmin, userId))) {
    throw new Error("Forbidden — moderator access required.");
  }
  return supabaseAdmin;
}

/** The review queue for moderators: open reports with child safety first, or every report. */
export const listReportsForReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ status: z.enum(["open", "all"]).optional().default("open") }).parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<ReviewReport[]> => {
    const admin = await requireModerator(context.userId);
    const { suspendedIds } = await import("@/lib/reports.server");
    let q = admin
      .from("content_reports" as never)
      .select(
        "id,created_at,status,reason,target_type,target_id,target_owner_id,reporter_id,details,snapshot,evidence_paths,action_taken,admin_note,authority_reference,reviewed_at,notified_at",
      )
      .order("created_at", { ascending: false })
      .limit(200);
    if (data.status === "open") q = q.eq("status", "open");
    const { data: rows, error } = await q;
    if (error) throw new Error((error as { message: string }).message);
    type Stored = {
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
      evidence_paths: string[] | null;
      action_taken: string | null;
      admin_note: string | null;
      authority_reference: string | null;
      reviewed_at: string | null;
      notified_at: string | null;
    };
    const list = (rows ?? []) as Stored[];

    const ids = list
      .flatMap((r) => [r.reporter_id, r.target_owner_id])
      .filter((v): v is string => !!v);
    const [profiles, suspended] = await Promise.all([
      ids.length
        ? admin
            .from("profiles")
            .select("id,handle,display_name")
            .in("id", Array.from(new Set(ids)))
        : Promise.resolve({
            data: [] as Array<{ id: string; handle: string | null; display_name: string | null }>,
          }),
      suspendedIds(
        admin,
        list.map((r) => r.target_owner_id ?? ""),
      ),
    ]);
    const byId = new Map((profiles.data ?? []).map((p) => [p.id, p]));
    const publicUrl = (path: string) =>
      admin.storage.from("creator-media").getPublicUrl(path).data.publicUrl;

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
      evidence_urls: (r.evidence_paths ?? []).map(publicUrl),
      action_taken: r.action_taken,
      admin_note: r.admin_note,
      authority_reference: r.authority_reference,
      reviewed_at: r.reviewed_at,
      notified: !!r.notified_at,
      reporter: r.reporter_id
        ? { id: r.reporter_id, handle: byId.get(r.reporter_id)?.handle ?? null }
        : null,
      owner: r.target_owner_id
        ? {
            id: r.target_owner_id,
            handle: byId.get(r.target_owner_id)?.handle ?? null,
            display_name: byId.get(r.target_owner_id)?.display_name ?? null,
            suspended: suspended.has(r.target_owner_id),
          }
        : null,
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
        action: z.enum(["remove", "suspend", "report_to_authorities", "dismiss"]),
        note: z.string().max(2000).nullable().optional().default(null),
        authority_reference: z.string().max(200).nullable().optional().default(null),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const admin = await requireModerator(context.userId);
    const reports = await import("@/lib/reports.server");
    try {
      return await reports.actOnReport(admin, context.userId, data);
    } catch (e) {
      if (e instanceof reports.ReportError) throw new Error(e.message);
      console.error("[reports] review action failed", data.report_id, data.action, e);
      throw new Error("That action failed. Nothing after the failed step was done; try again.");
    }
  });
