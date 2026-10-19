import { createFileRoute } from "@tanstack/react-router";

// Old name of /api/public/directory-collab, kept so a SokoSauti build or
// CREATORS_APP_WEBHOOK_URL that still points here keeps working: the same handler.
// Remove in stage 3 of the rename, once nothing delivers here.
export const Route = createFileRoute("/api/public/marketplace-collab")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleDirectoryCollabRequest } = await import("@/lib/directory-collab.server");
        return handleDirectoryCollabRequest(request);
      },
    },
  },
});
