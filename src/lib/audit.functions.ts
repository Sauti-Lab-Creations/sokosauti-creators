import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { UserFacingError } from "@/lib/userFacingError";

/** Anyone who isn't on the team, or whose role can't be read, gets this (C49). */
const STAFF_ONLY = "This page is for the SokoSauti team.";

export const beta50AuditLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId } = context;
    // has_role runs for the service role only (migration 0027, audit C-8: any signed-in user could ask
    // it which accounts are staff). The id is the caller's own, from the verified JWT.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: isAdmin, error: roleErr } = await supabaseAdmin.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    if (roleErr) {
      // Before the admin check: the database's words go to the log, never to the page.
      console.error("[audit] role check failed", roleErr);
      throw new UserFacingError(STAFF_ONLY, "forbidden");
    }
    if (!isAdmin) throw new UserFacingError(STAFF_ONLY, "forbidden");

    const { data, error } = await supabaseAdmin
      .from("beta50_audit_log" as never)
      .select("*")
      .order("redeemed_at", { ascending: false });
    if (error) {
      console.error("[audit] beta50 log read failed", error);
      throw new Error("audit log read failed");
    }

    const rows = (data ?? []) as Array<{
      redemption_id: string;
      user_id: string;
      redeemed_at: string;
      handle: string | null;
      display_name: string | null;
      email: string | null;
      grant_id: string | null;
      expires_at: string | null;
      granted_at: string | null;
      is_active: boolean | null;
      cancelled_at: string | null;
    }>;

    return {
      total: rows.length,
      remaining: Math.max(0, 50 - rows.length),
      rows,
    };
  });
