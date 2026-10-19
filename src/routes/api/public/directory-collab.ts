// Lifecycle push webhook from the SokoSauti brand app (SokoSauti's
// CREATORS_APP_WEBHOOK_URL). Authenticated by the HMAC signature only.
import { createFileRoute } from "@tanstack/react-router";
import { handleCollabWebhook } from "@/lib/collab-webhook.server";

export const Route = createFileRoute("/api/public/directory-collab")({
  server: {
    handlers: {
      POST: ({ request }) => handleCollabWebhook(request),
    },
  },
});
