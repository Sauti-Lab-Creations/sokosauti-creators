// Worker that empties storage_cleanup_queue (migration 0016): the files of deleted creator accounts
// and of settled booked posts (0021), after the booked posts' withdraw outbox. Served at
// /api/public/storage-cleanup. Requires the bearer token that migration 0016 created in
// Vault (storage_cleanup_secret) and its cron job sends. The database checks it
// (storage_cleanup_token_valid, service_role only, as SHA-256 digests), so the app's environment holds
// no copy: any other token, of any length or encoding, gets 401, and a failed check 503.
// A pass that keeps rows for a retry answers 500 with its counts, so the scheduler's response shows it.
import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Longer tokens are refused without asking the database (the token is 64 characters). */
const MAX_TOKEN_LENGTH = 512;

export const Route = createFileRoute("/api/public/storage-cleanup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = request.headers.get("authorization") ?? "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        if (!token || token.length > MAX_TOKEN_LENGTH) {
          return new Response("Unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const db = supabaseAdmin as unknown as SupabaseClient;
        const { data: valid, error: checkError } = await db.rpc("storage_cleanup_token_valid", {
          _token: token,
        });
        if (checkError) {
          console.error("[storage-cleanup] token check failed", checkError.message);
          return new Response("token check unavailable", { status: 503 });
        }
        if (valid !== true) {
          return new Response("Unauthorized", { status: 401 });
        }

        const { runStorageCleanup, runBookedPostSteps } =
          await import("@/lib/storage-cleanup.server");
        try {
          // Booked posts first (the withdraw outbox, then the release that queues settled files).
          const { withdrawDeliverableFor } = await import("@/lib/collab.server");
          const booked = await runBookedPostSteps(db, withdrawDeliverableFor);
          const result = await runStorageCleanup(db);
          const line =
            `[storage-cleanup] scanned=${result.scanned} removed=${result.removed} ` +
            `referenced=${result.referenced} kept=${result.kept} withdrawn=${booked.withdrawn} ` +
            `withdraw_failed=${booked.withdrawFailed} released=${booked.released}`;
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
