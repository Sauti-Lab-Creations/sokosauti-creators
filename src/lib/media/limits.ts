// Upload size limits, shared by the phone (the create flow rejects a file before any byte is sent)
// and the server (validateUploadedMedia). Day-1 check D1 found no per-bucket `file_size_limit`, so
// the 500 MB cap is ours (owner decision O5). Change it here and both sides follow.

const MB = 1024 * 1024;

/**
 * The largest video (or any stored file) we accept: 500 MiB, the limit the app had before the new
 * create flow (owner decision O5: keep it as it was). The app shows sizes the way Android counts them
 * (1 MB = 1,000,000 bytes, formatSize), so a file just over 500 MB on the phone is still accepted;
 * the copy names the limit as MAX_VIDEO_LABEL rather than formatting these bytes ("524 MB").
 */
export const MAX_VIDEO_BYTES = 500 * MB;

/** How the copy names MAX_VIDEO_BYTES. */
export const MAX_VIDEO_LABEL = "500 MB";

/** The largest stored image. Photos are re-encoded to JPEG on the phone, so only GIFs come close. */
export const MAX_IMAGE_BYTES = 25 * MB;

/** GIFs post unchanged (no crop, no re-encode) up to this size. */
export const MAX_GIF_BYTES = 8 * MB;

/**
 * A stored file whose type doesn't match its bytes is downloaded and re-uploaded with the right type
 * only up to this size (avatars, stories, older clients). Anything bigger is removed: a Worker has
 * about 128 MB of memory.
 */
export const MAX_REUPLOAD_BYTES = 40 * MB;
