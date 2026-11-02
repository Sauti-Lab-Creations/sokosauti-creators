// Server check of a stored upload (spec 5.6), behind validateUploadedMedia. It reads the size and
// stored type from the object's metadata and only the first bytes of the file, so a 500 MB original
// is never downloaded into a Worker with about 128 MB of memory.
import { MAX_IMAGE_BYTES, MAX_REUPLOAD_BYTES, MAX_VIDEO_BYTES } from "./limits";
import { SNIFF_BYTES, sniffMime } from "./sniff";
import { UserFacingError } from "@/lib/userFacingError";

export const NOT_FOUND = "Uploaded file not found";
export const TOO_LARGE = "File is too large.";
export const UNSUPPORTED =
  "Unsupported file type. Only JPEG, PNG, GIF, WebP, HEIC, MP4, MOV, and WebM are allowed.";
export const IMAGE_TOO_LARGE = "Image must be under 25 MB.";
export const MISMATCH = "File type doesn't match its contents.";

/** How long the signed URL used for the Range read lives, in seconds. */
export const HEAD_URL_SECONDS = 60;

/** The storage calls the check makes: a subset of a supabase-js bucket. */
export interface MediaBucket {
  list(
    dir: string,
    options: { search: string; limit: number },
  ): Promise<{ data: { name: string; metadata: Record<string, unknown> | null }[] | null }>;
  createSignedUrl(
    path: string,
    expiresIn: number,
  ): Promise<{ data: { signedUrl: string } | null; error: unknown }>;
  download(path: string): Promise<{ data: Blob | null; error: unknown }>;
  upload(
    path: string,
    body: Uint8Array,
    options: { upsert: boolean; contentType: string },
  ): Promise<{ error: unknown }>;
  remove(paths: string[]): Promise<unknown>;
}

/**
 * The first `SNIFF_BYTES` of a stored file, through a short-lived signed URL with a Range request.
 * A server that ignores the Range answers 200 with the whole file: we read the first chunk and
 * cancel the rest, so the video never streams into the Worker (day-1 check D10).
 */
async function readHead(
  bucket: MediaBucket,
  path: string,
  fetchImpl: typeof fetch,
): Promise<Uint8Array> {
  const { data, error } = await bucket.createSignedUrl(path, HEAD_URL_SECONDS);
  if (error || !data?.signedUrl) throw new UserFacingError(NOT_FOUND, "not_found");
  const res = await fetchImpl(data.signedUrl, {
    headers: { Range: `bytes=0-${SNIFF_BYTES - 1}` },
  });
  if (res.status === 400 || res.status === 404) throw new UserFacingError(NOT_FOUND, "not_found");
  if (!res.ok || !res.body) {
    // The storage status goes to the log only (user-safe-errors C32).
    console.error("[media] uploaded file head read failed", res.status);
    throw new UserFacingError(
      "We couldn't read the uploaded file. Try uploading it again.",
      "unavailable",
    );
  }
  const reader = res.body.getReader();
  const head = new Uint8Array(SNIFF_BYTES);
  let got = 0;
  try {
    while (got < SNIFF_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const take = Math.min(value.length, SNIFF_BYTES - got);
      head.set(value.subarray(0, take), got);
      got += take;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return head.slice(0, got);
}

/**
 * A video stored under another video type: a .m4v's "video/x-m4v" on MP4 bytes, an MKV's
 * "video/x-matroska" on its WebM bytes (Chat stories and the rollback sheet upload with the
 * browser's File.type). A browser can't run either as a page or script, so it is served as stored.
 */
function videoUnderVideoType(stored: string | null, sniffed: string): boolean {
  return (
    !!stored &&
    stored.startsWith("video/") &&
    sniffed.startsWith("video/") &&
    !/xml|html|script/.test(stored)
  );
}

/**
 * Checks a stored upload and returns its real type. A file that is too large, isn't a supported
 * image or video, or whose stored type doesn't match its bytes is removed at once, so its public URL
 * can't serve it. A small mismatched file (avatars, stories, older clients) is re-uploaded with the
 * sniffed type instead, as before. A bigger one is too big to re-upload in a Worker: a video under
 * another video type stays as it is, anything else is removed. The create flow always sends the
 * sniffed type, so its videos never take either path.
 */
export async function validateStoredMedia(
  bucket: MediaBucket,
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ contentType: string }> {
  const slash = path.lastIndexOf("/");
  const dir = path.slice(0, slash);
  const name = path.slice(slash + 1);
  const { data: listed } = await bucket.list(dir, { search: name, limit: 10 });
  const meta = (listed ?? []).find((o) => o.name === name)?.metadata;
  if (!meta) throw new UserFacingError(NOT_FOUND, "not_found");
  const size = Number(meta.size ?? 0);
  const stored =
    typeof meta.mimetype === "string" ? meta.mimetype.split(";")[0].trim().toLowerCase() : null;

  if (size > MAX_VIDEO_BYTES) {
    await bucket.remove([path]);
    throw new UserFacingError(TOO_LARGE, "too_large");
  }
  const sniffed = sniffMime(await readHead(bucket, path, fetchImpl));
  if (!sniffed) {
    // Not a real image or video: remove it now so the public URL cannot serve it.
    await bucket.remove([path]);
    throw new UserFacingError(UNSUPPORTED, "invalid");
  }
  if (sniffed.startsWith("image/") && size > MAX_IMAGE_BYTES) {
    await bucket.remove([path]);
    throw new UserFacingError(IMAGE_TOO_LARGE, "too_large");
  }
  if (stored !== sniffed) {
    if (size > MAX_REUPLOAD_BYTES) {
      if (videoUnderVideoType(stored, sniffed)) return { contentType: sniffed };
      await bucket.remove([path]);
      throw new UserFacingError(MISMATCH, "invalid");
    }
    // Force the stored Content-Type to the sniffed value so a client-supplied "image/svg+xml" or
    // "text/html" cannot be served back to viewers.
    const { data: file, error } = await bucket.download(path);
    if (error || !file) throw new UserFacingError(NOT_FOUND, "not_found");
    if (file.size > MAX_REUPLOAD_BYTES) {
      await bucket.remove([path]);
      throw new UserFacingError(MISMATCH, "invalid");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The object could have been replaced since the Range read: check the bytes we re-upload.
    if (sniffMime(bytes) !== sniffed) {
      await bucket.remove([path]);
      throw new UserFacingError(MISMATCH, "invalid");
    }
    const { error: upErr } = await bucket.upload(path, bytes, {
      upsert: true,
      contentType: sniffed,
    });
    if (upErr) {
      console.error("[media] re-upload with the sniffed type failed", upErr);
      throw new UserFacingError("We couldn't save your upload. Try again.", "unavailable");
    }
  }
  return { contentType: sniffed };
}
