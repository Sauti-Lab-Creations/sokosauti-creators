// Worker that empties storage_cleanup_queue (migration 0016): the files of deleted creator accounts.
// Served at /api/public/storage-cleanup. Requires the STORAGE_CLEANUP_SECRET bearer token, checked the
// same way as the booking-invites cron (/api/public/cron/booking-invites).
import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";

export const Route = createFileRoute("/api/public/storage-cleanup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expected = process.env["STORAGE_CLEANUP_SECRET"];
        const auth = request.headers.get("authorization") ?? "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        if (!expected || !token || token.length !== expected.length) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { timingSafeEqual } = await import("node:crypto");
        if (!timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
          return new Response("Unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runStorageCleanup } = await import("@/lib/storage-cleanup.server");
        try {
          const result = await runStorageCleanup(supabaseAdmin as unknown as SupabaseClient);
          console.log(
            `[storage-cleanup] scanned=${result.scanned} removed=${result.removed} kept=${result.kept}`,
          );
          return Response.json({ ok: true, ...result });
        } catch (e) {
          console.error("[storage-cleanup] failed", e instanceof Error ? e.message : "unknown");
          return new Response("storage cleanup failed", { status: 500 });
        }
      },
    },
  },
});
