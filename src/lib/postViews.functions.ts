import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createHash } from "crypto";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Derive a stable, privacy-preserving fingerprint of the calling network.
 * We combine the client-provided browser key with the request IP + a coarse
 * user-agent bucket, so that:
 *   - the same browser on the same network counts once (dedupe),
 *   - the same browser roaming to a new network counts as a fresh view,
 *   - private / cleared browsers still dedupe by network + UA.
 */
function networkScopedAnonKey(clientKey: string): string {
  let ip = "";
  let ua = "";
  try {
    const req = getRequest();
    const h = req?.headers;
    if (h) {
      ip =
        h.get("cf-connecting-ip") ||
        h.get("x-real-ip") ||
        (h.get("x-forwarded-for") || "").split(",")[0].trim() ||
        "";
      ua = h.get("user-agent") || "";
    }
  } catch {
    /* getRequest is only available inside a server-fn handler; ignore */
  }
  const uaBucket = ua.slice(0, 64); // coarse — same browser family = same bucket
  return createHash("sha256").update(`${clientKey}|${ip}|${uaBucket}`).digest("hex");
}

export const incrementAnonPostView = createServerFn({ method: "POST" })
  .inputValidator((input: { postId: string; anonKey: string }) => {
    if (!input || typeof input.postId !== "string" || !UUID_RE.test(input.postId)) {
      throw new Error("Invalid postId");
    }
    const key = typeof input.anonKey === "string" ? input.anonKey.trim() : "";
    // Empty client keys still get counted — the server-derived IP+UA hash
    // gives us a stable dedupe identifier even when localStorage is blocked.
    return { postId: input.postId, anonKey: key || "anon" };
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const dedupeKey = networkScopedAnonKey(data.anonKey);
    // RPC runs SECURITY DEFINER; called with no auth.uid() it takes the anon
    // path and dedupes via post_anon_views(anon_key).
    const { error } = await supabaseAdmin.rpc("increment_post_views", {
      _post_id: data.postId,
      _anon_key: dedupeKey,
    });
    if (error) throw error;
    return { ok: true };
  });
