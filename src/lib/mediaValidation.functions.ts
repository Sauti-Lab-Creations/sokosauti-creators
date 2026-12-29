import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { UserFacingError } from "@/lib/userFacingError";

const BUCKET = "creator-media";

/** A path that isn't the caller's own upload (user-safe-errors C34: no "Invalid path" or "Forbidden"). */
const UNUSABLE = "We couldn't use that file. Try uploading it again.";

// Checks an upload's real type from its first bytes (src/lib/media/validateStored.server.ts):
// server-side sniffing stops an attacker from disguising an SVG, HTML page or script as an image or
// video through the client-supplied Content-Type. Only metadata and the first 64 bytes are read, so
// large originals are never downloaded.
export const validateUploadedMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { path: string }) => {
    if (!input || typeof input.path !== "string") throw new UserFacingError(UNUSABLE, "invalid");
    const path = input.path;
    if (path.length === 0 || path.length > 512) throw new UserFacingError(UNUSABLE, "invalid");
    if (path.includes("..") || path.startsWith("/") || path.includes("\\")) {
      throw new UserFacingError(UNUSABLE, "invalid");
    }
    return { path };
  })
  .handler(async ({ data, context }) => {
    // Path must be scoped to the caller: either "<userId>/..." or "avatars/<userId>/...".
    const uid = context.userId;
    const owned = data.path.startsWith(`${uid}/`) || data.path.startsWith(`avatars/${uid}/`);
    if (!owned) throw new UserFacingError(UNUSABLE, "forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { validateStoredMedia } = await import("@/lib/media/validateStored.server");
    return await validateStoredMedia(supabaseAdmin.storage.from(BUCKET), data.path);
  });
