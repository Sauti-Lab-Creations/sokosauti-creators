// Lifecycle push webhook from the SokoSauti brand app (old path, kept while
// SokoSauti's CREATORS_APP_WEBHOOK_URL moves to /api/public/directory-collab).
import { createFileRoute } from "@tanstack/react-router";
import { handleCollabWebhook } from "@/lib/collab-webhook.server";

export const Route = createFileRoute("/api/public/marketplace-collab")({
  server: {
    handlers: {
      POST: ({ request }) => handleCollabWebhook(request),
    },
  },
});
