// Server validation of a stored upload (validateUploadedMedia, through
// src/lib/media/validateStored.server.ts, spec 5.6): it reads the size and type from metadata and
// only the first 64 bytes through a Range request, so a 300 MB original is never downloaded into the
// Worker.
import { describe, expect, it, vi } from "vitest";
import {
  IMAGE_TOO_LARGE,
  MISMATCH,
  NOT_FOUND,
  TOO_LARGE,
  UNSUPPORTED,
  validateStoredMedia,
  type MediaBucket,
} from "../../src/lib/media/validateStored.server";
import { MAX_REUPLOAD_BYTES, MAX_VIDEO_BYTES } from "../../src/lib/media/limits";

const MB = 1024 * 1024;
const PATH = "user-1/1700000000000-abcde-media.mp4";
const MP4 = new Uint8Array([0, 0, 0, 0x18, ...bytes("ftypisom"), 0, 0, 2, 0, ...bytes("isomiso2")]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, ...bytes("JFIF"), 0, 1, 1, 0]);
const SVG = new Uint8Array(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));

function bytes(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0));
}

/** The whole stored file: its header, then filler up to `size` (only the header is ever read). */
function padded(head: Uint8Array, length = 4096): Uint8Array {
  const out = new Uint8Array(length);
  out.set(head);
  return out;
}

type Stored = { head: Uint8Array; size: number; mimetype?: string };

function fakeBucket(stored: Stored | null) {
  const removed: string[] = [];
  const uploads: { path: string; contentType: string; size: number }[] = [];
  const downloads: string[] = [];
  const bucket: MediaBucket = {
    async list(_dir, { search }) {
      if (!stored) return { data: [] };
      return {
        data: [
          { name: "other.mp4", metadata: { size: 1, mimetype: "video/mp4" } },
          { name: search, metadata: { size: stored.size, mimetype: stored.mimetype } },
        ],
      };
    },
    async createSignedUrl(path) {
      return { data: { signedUrl: `https://storage.test/sign/${path}?token=t` }, error: null };
    },
    async download(path) {
      downloads.push(path);
      return { data: new Blob([padded(stored!.head) as BlobPart]), error: null };
    },
    async upload(path, body, options) {
      uploads.push({ path, contentType: options.contentType, size: body.byteLength });
      return { error: null };
    },
    async remove(paths) {
      removed.push(...paths);
      return {};
    },
  };
  return { bucket, removed, uploads, downloads };
}

/** A fetch that honours the Range header (206) or ignores it and streams everything (200). */
function fakeFetch(file: Uint8Array, mode: "206" | "200") {
  const cancel = vi.fn();
  const calls: { url: string; range: string | null }[] = [];
  let pulled = 0;
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("Range");
    calls.push({ url: String(url), range });
    const body = mode === "206" ? file.slice(0, 64) : file;
    // Streams the body 16 bytes at a time, so the reader has to loop and then cancel.
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= body.length) return controller.close();
        controller.enqueue(body.slice(pulled, pulled + 16));
        pulled += 16;
      },
      cancel,
    });
    return new Response(stream, { status: mode === "206" ? 206 : 200 });
  }) as typeof fetch;
  return { impl, cancel, calls, pulled: () => pulled };
}

describe("validateStoredMedia", () => {
  it("reads only the first 64 bytes with a Range request (206) and never downloads", async () => {
    const { bucket, removed, downloads, uploads } = fakeBucket({
      head: MP4,
      size: 300 * MB,
      mimetype: "video/mp4",
    });
    const f = fakeFetch(padded(MP4), "206");
    await expect(validateStoredMedia(bucket, PATH, f.impl)).resolves.toEqual({
      contentType: "video/mp4",
    });
    expect(f.calls).toEqual([
      { url: `https://storage.test/sign/${PATH}?token=t`, range: "bytes=0-63" },
    ]);
    expect(downloads).toEqual([]);
    expect(uploads).toEqual([]);
    expect(removed).toEqual([]);
  });

  it("reads the first chunk of a 200 response and cancels the rest", async () => {
    const { bucket } = fakeBucket({ head: MP4, size: 300 * MB, mimetype: "video/mp4" });
    const f = fakeFetch(padded(MP4, 1 * MB), "200");
    await expect(validateStoredMedia(bucket, PATH, f.impl)).resolves.toEqual({
      contentType: "video/mp4",
    });
    expect(f.cancel).toHaveBeenCalledTimes(1);
    expect(f.pulled()).toBeLessThan(1024);
  });

  it("re-uploads a mismatched file of 40 MB or less with the sniffed type (legacy path)", async () => {
    const { bucket, uploads, downloads, removed } = fakeBucket({
      head: MP4,
      size: MAX_REUPLOAD_BYTES,
      mimetype: "application/octet-stream",
    });
    const f = fakeFetch(padded(MP4), "206");
    await expect(validateStoredMedia(bucket, PATH, f.impl)).resolves.toEqual({
      contentType: "video/mp4",
    });
    expect(downloads).toEqual([PATH]);
    expect(uploads).toEqual([{ path: PATH, contentType: "video/mp4", size: 4096 }]);
    expect(removed).toEqual([]);
  });

  it("re-uploads a small image whose stored type is wrong (avatars, older clients)", async () => {
    const { bucket, uploads } = fakeBucket({ head: JPEG, size: 2 * MB, mimetype: "image/svg+xml" });
    const f = fakeFetch(padded(JPEG), "206");
    await expect(validateStoredMedia(bucket, "user-1/a-cover.jpg", f.impl)).resolves.toEqual({
      contentType: "image/jpeg",
    });
    expect(uploads).toEqual([
      { path: "user-1/a-cover.jpg", contentType: "image/jpeg", size: 4096 },
    ]);
  });

  it("removes a mismatched file over 40 MB instead of downloading it", async () => {
    const { bucket, removed, downloads } = fakeBucket({
      head: MP4,
      size: MAX_REUPLOAD_BYTES + 1,
      mimetype: "application/octet-stream",
    });
    const f = fakeFetch(padded(MP4), "206");
    await expect(validateStoredMedia(bucket, PATH, f.impl)).rejects.toThrow(MISMATCH);
    expect(removed).toEqual([PATH]);
    expect(downloads).toEqual([]);
  });

  it("keeps a big video stored under another video type (a .m4v story, an MKV)", async () => {
    for (const mimetype of ["video/x-m4v", "video/x-matroska"]) {
      const { bucket, removed, downloads, uploads } = fakeBucket({
        head: MP4,
        size: 60 * MB,
        mimetype,
      });
      const f = fakeFetch(padded(MP4), "206");
      await expect(validateStoredMedia(bucket, PATH, f.impl)).resolves.toEqual({
        contentType: "video/mp4",
      });
      expect(removed).toEqual([]);
      expect(downloads).toEqual([]);
      expect(uploads).toEqual([]);
    }
  });

  it("still removes a big video stored under a type a browser could run", async () => {
    for (const mimetype of ["text/html", "image/svg+xml", "video/x-script"]) {
      const { bucket, removed } = fakeBucket({ head: MP4, size: 60 * MB, mimetype });
      const f = fakeFetch(padded(MP4), "206");
      await expect(validateStoredMedia(bucket, PATH, f.impl)).rejects.toThrow(MISMATCH);
      expect(removed).toEqual([PATH]);
    }
  });

  it("removes a file the sniffer doesn't recognise", async () => {
    const { bucket, removed } = fakeBucket({ head: SVG, size: 2048, mimetype: "image/png" });
    const f = fakeFetch(padded(SVG), "206");
    await expect(validateStoredMedia(bucket, "user-1/x-cover.png", f.impl)).rejects.toThrow(
      UNSUPPORTED,
    );
    expect(removed).toEqual(["user-1/x-cover.png"]);
  });

  it("removes an image over 25 MB", async () => {
    const { bucket, removed } = fakeBucket({ head: JPEG, size: 26 * MB, mimetype: "image/jpeg" });
    const f = fakeFetch(padded(JPEG), "206");
    await expect(validateStoredMedia(bucket, "user-1/x-cover.jpg", f.impl)).rejects.toThrow(
      IMAGE_TOO_LARGE,
    );
    expect(removed).toEqual(["user-1/x-cover.jpg"]);
  });

  it("removes a file over the video limit before reading any bytes", async () => {
    const { bucket, removed } = fakeBucket({
      head: MP4,
      size: MAX_VIDEO_BYTES + 1,
      mimetype: "video/mp4",
    });
    const f = fakeFetch(padded(MP4), "206");
    await expect(validateStoredMedia(bucket, PATH, f.impl)).rejects.toThrow(TOO_LARGE);
    expect(removed).toEqual([PATH]);
    expect(f.calls).toEqual([]);
  });

  it("says not found when the object or its metadata is missing", async () => {
    const { bucket } = fakeBucket(null);
    const f = fakeFetch(padded(MP4), "206");
    await expect(validateStoredMedia(bucket, PATH, f.impl)).rejects.toThrow(NOT_FOUND);
  });
});
