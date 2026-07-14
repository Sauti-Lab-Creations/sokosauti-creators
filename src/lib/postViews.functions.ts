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
    // RPC runs SECURITY DEFINER; called with no auth.uid() it takes the anon path
    // and dedupes via post_anon_views(anon_key).
    const { error } = await supabaseAdmin.rpc("increment_post_views", {
      _post_id: data.postId,
      _anon_key: data.anonKey,
    });
    if (error) throw error;
    return { ok: true };
  });
