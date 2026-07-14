import { createServerFn } from "@tanstack/react-start";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const incrementAnonPostView = createServerFn({ method: "POST" })
  .inputValidator((input: { postId: string; anonKey: string }) => {
    if (!input || typeof input.postId !== "string" || !UUID_RE.test(input.postId)) {
      throw new Error("Invalid postId");
    }
    const key = typeof input.anonKey === "string" ? input.anonKey.trim() : "";
    if (key.length < 8 || key.length > 128) throw new Error("Invalid anonKey");
    return { postId: input.postId, anonKey: key };
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: insertErr } = await supabaseAdmin
      .from("post_anon_views")
      .insert({ post_id: data.postId, anon_key: data.anonKey });
    if (insertErr) {
      // Unique violation → already counted this anon viewer; treat as success.
      if ((insertErr as { code?: string }).code === "23505") return { ok: true, counted: false };
      throw insertErr;
    }
    const { error: updErr } = await supabaseAdmin.rpc("increment_post_views_admin_bump" as never, {
      _post_id: data.postId,
    } as never);
    // Fallback: direct increment if the helper RPC doesn't exist.
    if (updErr) {
      const { data: row } = await supabaseAdmin
        .from("posts")
        .select("views")
        .eq("id", data.postId)
        .maybeSingle();
      const next = (row?.views ?? 0) + 1;
      await supabaseAdmin.from("posts").update({ views: next }).eq("id", data.postId);
    }
    return { ok: true, counted: true };
  });
