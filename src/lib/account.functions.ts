import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const handleRe = /^@?[a-zA-Z0-9_.]{1,40}$/;

const UpdateSchema = z.object({
  display_name: z.string().min(1).max(80).optional(),
  handle: z.string().min(2).max(40).regex(/^[a-z0-9_]+$/i, "Letters, numbers, underscores only").optional(),
  bio: z.string().max(500).optional().nullable(),
  avatar_url: z
    .string()
    .max(500)
    .refine((v) => v === "" || (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !v.startsWith("//")), {
      message: "Avatar must be an internal storage path",
    })
    .optional()
    .nullable(),
  instagram_handle: z.string().regex(handleRe, "Invalid handle").max(40).optional().nullable(),
  tiktok_handle: z.string().regex(handleRe, "Invalid handle").max(40).optional().nullable(),
  x_handle: z.string().regex(handleRe, "Invalid handle").max(40).optional().nullable(),
  instagram_followers: z.number().int().min(0).max(10_000_000_000).optional().nullable(),
  tiktok_followers: z.number().int().min(0).max(10_000_000_000).optional().nullable(),
  x_followers: z.number().int().min(0).max(10_000_000_000).optional().nullable(),
  // Marketplace listing fields (required to upgrade)
  niche: z.string().min(2).max(60).optional().nullable(),
  region: z.string().min(2).max(60).optional().nullable(),
  city: z.string().min(2).max(60).optional().nullable(),
  languages: z.array(z.string().min(2).max(40)).max(10).optional().nullable(),
});



export const updateProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => UpdateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const patch: Record<string, unknown> = { ...data };
    if (typeof patch.handle === "string") patch.handle = (patch.handle as string).toLowerCase();
    if (patch.handle) {
      const { data: clash } = await supabase
        .from("profiles")
        .select("id")
        .eq("handle", patch.handle as string)
        .neq("id", userId)
        .maybeSingle();
      if (clash) throw new Error("That username is taken");
    }
    const { error } = await supabase.from("profiles").update(patch as any).eq("id", userId);
    if (error) throw error;
    // Re-push to marketplace if the profile is premium (handle/bio/socials may have changed)
    try {
      const { data: prof } = await supabase
        .from("profiles")
        .select("is_premium")
        .eq("id", userId)
        .maybeSingle();
      if (prof?.is_premium) {
        const { pushToMarketplace } = await import("@/lib/marketplace.server");
        await pushToMarketplace(userId, "upserted");
      }
    } catch (e) {
      console.error("[updateProfile marketplace push]", e);
    }
    return { ok: true };
  });


export const disableAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    await supabase.from("profiles").update({ disabled: true } as any).eq("id", userId);
    return { ok: true };
  });

export const deleteAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (error) throw error;
    return { ok: true };
  });

export const myEngagement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data: posts } = await supabase.from("posts").select("id,views").eq("creator_id", userId);
    const ids = (posts ?? []).map((p: any) => p.id);
    if (ids.length === 0) return { likes: 0, views: 0 };
    const [{ count: likes }] = await Promise.all([
      supabase.from("likes").select("post_id", { count: "exact", head: true }).in("post_id", ids),
    ]);
    const views = (posts ?? []).reduce((s: number, p: any) => s + (p.views ?? 0), 0);
    return { likes: likes ?? 0, views };
  });
