import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const BUCKET = "creator-media";
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

// Magic-byte signatures for the media types we accept. Server-side sniffing
// prevents an attacker from disguising an SVG/HTML/script as an image or video
// via the client-supplied Content-Type.
function sniffMime(buf: Uint8Array): string | null {
  const b = buf;
  const eq = (offset: number, sig: number[]) =>
    sig.every((v, i) => b[offset + i] === v);
  const ascii = (offset: number, s: string) =>
    [...s].every((c, i) => b[offset + i] === c.charCodeAt(0));

  if (b.length < 12) return null;
  // JPEG: FF D8 FF
  if (eq(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (eq(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // GIF87a / GIF89a
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
  // WEBP: 'RIFF' .... 'WEBP'
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  // HEIC/HEIF/MP4/MOV/M4V: 'ftyp' at offset 4
  if (ascii(4, "ftyp")) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    // Video containers
    if (["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "dash", "M4V ", "M4VH", "M4VP", "mmp4"].includes(brand)) return "video/mp4";
    if (brand === "qt  ") return "video/quicktime";
    // HEIC images
    if (["heic", "heix", "heis", "hevc", "hevx", "mif1", "msf1"].includes(brand)) return "image/heic";
  }
  // WebM / Matroska (EBML header 1A 45 DF A3)
  if (eq(0, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  return null;
}

export const validateUploadedMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { path: string }) => {
    if (!input || typeof input.path !== "string") throw new Error("Invalid path");
    const path = input.path;
    if (path.length === 0 || path.length > 512) throw new Error("Invalid path");
    if (path.includes("..") || path.startsWith("/") || path.includes("\\")) {
      throw new Error("Invalid path");
    }
    return { path };
  })
  .handler(async ({ data, context }) => {
    // Path must be scoped to the caller: either "<userId>/..." or "avatars/<userId>/...".
    const uid = context.userId;
    const owned = data.path.startsWith(`${uid}/`) || data.path.startsWith(`avatars/${uid}/`);
    if (!owned) throw new Error("Forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Enforce a size cap from object metadata before pulling bytes into memory.
    const slash = data.path.lastIndexOf("/");
    const dir = data.path.slice(0, slash);
    const name = data.path.slice(slash + 1);
    const { data: listed } = await supabaseAdmin.storage.from(BUCKET).list(dir, { search: name, limit: 10 });
    const meta = (listed ?? []).find((o) => o.name === name);
    const metaSize = Number((meta?.metadata as { size?: number } | null)?.size ?? 0);
    if (!meta) throw new Error("Uploaded file not found");
    if (metaSize > MAX_VIDEO_BYTES) {
      await supabaseAdmin.storage.from(BUCKET).remove([data.path]);
      throw new Error("File is too large.");
    }
    const { data: file, error } = await supabaseAdmin.storage.from(BUCKET).download(data.path);
    if (error || !file) throw new Error("Uploaded file not found");
    if (file.size > MAX_VIDEO_BYTES) {
      await supabaseAdmin.storage.from(BUCKET).remove([data.path]);
      throw new Error("File is too large.");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffMime(bytes);
    if (!sniffed) {
      // Not a real image/video — remove immediately so the public URL cannot serve it.
      await supabaseAdmin.storage.from(BUCKET).remove([data.path]);
      throw new Error("Unsupported file type. Only JPEG, PNG, GIF, WebP, HEIC, MP4, MOV, and WebM are allowed.");
    }
    if (sniffed.startsWith("image/") && bytes.byteLength > MAX_IMAGE_BYTES) {
      await supabaseAdmin.storage.from(BUCKET).remove([data.path]);
      throw new Error("Image must be under 25 MB.");
    }
    // Force the object's stored Content-Type to the sniffed value so a client-supplied
    // "image/svg+xml" or "text/html" cannot be served back to viewers.
    const { error: upErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(data.path, bytes, { upsert: true, contentType: sniffed });
    if (upErr) throw upErr;
    return { contentType: sniffed };
  });
