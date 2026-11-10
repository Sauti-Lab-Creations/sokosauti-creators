// The content type an upload to creator-media is stored with. creator-media takes only the photo
// and video types in drizzle 0030 (CREATOR_MEDIA_TYPES), so a file whose browser gives no type
// (Chrome on Windows reports an iPhone HEIC photo as "") is typed from its extension, which every
// upload path has already checked against its own allow-list.

/** The types creator-media accepts; drizzle/migrations/0030_creator_media_types.sql lists the same. */
export const CREATOR_MEDIA_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-m4v",
  "video/3gpp",
] as const;

const BY_EXT: Record<string, (typeof CREATOR_MEDIA_TYPES)[number]> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  "3gp": "video/3gpp",
};

/** The file's own type, or the one its extension names when the browser gave none. */
export function uploadType(file: { name: string; type: string }): string {
  if (file.type) return file.type;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  return BY_EXT[ext] ?? "application/octet-stream";
}
