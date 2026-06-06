import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const recordLegalConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: Record<string, never>) => data)
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const now = new Date().toISOString();
    const { error } = await supabase
      .from("profiles")
      .update({
        accepted_privacy_at: now,
        accepted_terms_at: now,
      } as any)
      .eq("id", userId);
    if (error) throw new Error("Failed to record consent");
    return { ok: true };
  });
