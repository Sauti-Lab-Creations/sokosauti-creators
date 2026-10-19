import { createFileRoute } from "@tanstack/react-router";

// Lifecycle push webhook from the SokoSauti brand app (its CREATORS_APP_WEBHOOK_URL),
// HMAC-signed with the shared directory secret. The old /api/public/marketplace-collab
// runs the same handler until stage 3 of the rename.
export const Route = createFileRoute("/api/public/directory-collab")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleDirectoryCollabRequest } = await import("@/lib/directory-collab.server");
        return handleDirectoryCollabRequest(request);
      },
    },
  },
});
