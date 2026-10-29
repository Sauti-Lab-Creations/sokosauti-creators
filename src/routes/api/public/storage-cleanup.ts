// Worker that empties storage_cleanup_queue (migration 0016): the files of deleted creator accounts.
// Served at /api/public/storage-cleanup. Requires the STORAGE_CLEANUP_SECRET bearer token. The token
// and the secret are compared as SHA-256 digests, so any token, of any length or encoding, gets 401.
// A pass that keeps rows for a retry answers 500 with its counts, so the scheduler's response shows it.
import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";

export const Route = createFileRoute("/api/public/storage-cleanup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expected = process.env["STORAGE_CLEANUP_SECRET"];
        const auth = request.headers.get("authorization") ?? "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        if (!expected || !token) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { createHash, timingSafeEqual } = await import("node:crypto");
        const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
        if (!timingSafeEqual(digest(token), digest(expected))) {
          return new Response("Unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runStorageCleanup } = await import("@/lib/storage-cleanup.server");
        try {
          const result = await runStorageCleanup(supabaseAdmin as unknown as SupabaseClient);
          const line =
            `[storage-cleanup] scanned=${result.scanned} removed=${result.removed} ` +
            `referenced=${result.referenced} kept=${result.kept}`;
          if (result.kept > 0) {
            console.error(`${line} (rows kept for a retry)`);
            return Response.json({ ok: false, ...result }, { status: 500 });
          }
          console.log(line);
          return Response.json({ ok: true, ...result });
        } catch (e) {
          console.error("[storage-cleanup] failed", e instanceof Error ? e.message : "unknown");
          return new Response("storage cleanup failed", { status: 500 });
        }
      },
    },
  },
});
