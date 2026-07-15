import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const beta50AuditLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data: isAdmin, error: roleErr } = await supabase.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    if (roleErr) throw new Error(roleErr.message);
    if (!isAdmin) throw new Error("Forbidden — admin access required.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("beta50_audit_log" as never)
      .select("*")
      .order("redeemed_at", { ascending: false });
    if (error) throw new Error(error.message);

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
