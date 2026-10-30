// SokoSauti's ad messages to this app (AD-SPEC 4.3): asset.save, asset.delete, asset.preview,
// assets.status and collab.changed, signed with X-Sync inside the bound envelope. The handler is
// src/lib/brand-ads.server.ts; it checks the signature, the envelope and the action before anything
// is loaded, and answers 404 not_ready until migration 0023 is applied.
import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";

export const Route = createFileRoute("/api/public/sokosauti/ads")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleSokoSautiAds } = await import("@/lib/brand-ads.server");
        return handleSokoSautiAds(request, async () => {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const admin = supabaseAdmin as unknown as SupabaseClient;
          const { suspendedIdsStrict } = await import("@/lib/reports.server");
          const { listBookingsForUser } = await import("@/lib/collab.server");
          return {
            admin,
            suspended: (ids) => suspendedIdsStrict(admin, ids),
            reconcile: async (creatorId) => {
              await listBookingsForUser(creatorId);
            },
          };
        });
      },
    },
  },
});
