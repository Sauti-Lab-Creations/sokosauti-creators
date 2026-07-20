import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createHash } from "crypto";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const recordPostView = createServerFn({ method: "POST" })
  .inputValidator((input: { postId: string; anonKey?: string }) => {
    if (!input || typeof input.postId !== "string" || !UUID_RE.test(input.postId)) {
      throw new Error("Invalid postId");
    }
    const key = typeof input.anonKey === "string" ? input.anonKey.trim() : "";
    return { postId: input.postId, anonKey: key || "anon" };
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const req = getRequest();
    const headers = req?.headers;
    const authHeader = headers?.get("authorization") ?? "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    let viewerId: string | null = null;

    if (token) {
      const { data: userData } = await supabaseAdmin.auth.getUser(token);
      if (userData.user?.id && UUID_RE.test(userData.user.id)) viewerId = userData.user.id;
    }

    const ip =
      headers?.get("cf-connecting-ip") ||
      headers?.get("x-real-ip") ||
      (headers?.get("x-forwarded-for") || "").split(",")[0].trim() ||
      "";
    const uaBucket = (headers?.get("user-agent") || "").slice(0, 64);
    // Combine the persistent browser key with the network fingerprint so:
    //  - the same browser cannot inflate views by refreshing or switching networks
    //  - different real browsers on the same network still count as separate viewers
    const anonBasis = `${data.anonKey}|${ip}|${uaBucket}`;
    const dedupeKey = createHash("sha256").update(anonBasis).digest("hex");

    const rpcArgs: { _post_id: string; _viewer_id?: string; _anon_key?: string } = {
      _post_id: data.postId,
    };
    if (viewerId) rpcArgs._viewer_id = viewerId;
    else rpcArgs._anon_key = dedupeKey;

    const { data: views, error } = await supabaseAdmin.rpc("record_post_view", rpcArgs);
    if (error) throw error;
    return { ok: true, views: typeof views === "number" ? views : 0 };
  });

export const incrementAnonPostView = recordPostView;

export const getPostMetrics = createServerFn({ method: "GET" })
  .inputValidator((input: { postId: string }) => {
    if (!input || typeof input.postId !== "string" || !UUID_RE.test(input.postId)) {
      throw new Error("Invalid postId");
    }
    return { postId: input.postId };
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [{ count: likes, error: likesError }, { count: comments, error: commentsError }, { data: post, error: postError }] = await Promise.all([
      supabaseAdmin.from("likes").select("post_id", { count: "exact", head: true }).eq("post_id", data.postId),
      supabaseAdmin.from("comments").select("id", { count: "exact", head: true }).eq("post_id", data.postId),
      supabaseAdmin.from("posts").select("views").eq("id", data.postId).maybeSingle(),
    ]);
    if (likesError || commentsError || postError) throw likesError ?? commentsError ?? postError;
    return { likes: likes ?? 0, comments: comments ?? 0, views: post?.views ?? 0 };
  });
