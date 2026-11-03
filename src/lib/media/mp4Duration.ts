// A video's length from its MP4 (ISO BMFF, also QuickTime .mov) boxes, read with a few small range
// reads: the movie header (moov > mvhd) holds the timescale and the duration. Used by the community
// normaliser's server check (security week 1, CR-S3): a helper's re-encode must be as long as the
// original, within a small tolerance, before it may replace what the original plays.
//
// Nothing is decoded and nothing large is read: top-level box headers are walked (16 bytes each) until
// moov, then moov's children until mvhd. A file whose moov sits at the start (the normaliser's output,
// "faststart") resolves from the first read. Anything unexpected answers null (unknown), never a guess.

/** Reads `length` bytes from `start` (fewer at the end of the file). */
export type RangeReader = (start: number, length: number) => Promise<Uint8Array>;

/** How much the first read takes, to resolve a faststart file in one request. */
export const FIRST_READ_BYTES = 64 * 1024;

const MAX_BOXES = 64;

function u32(b: Uint8Array, at: number): number {
  return ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!;
}

function u64(b: Uint8Array, at: number): number {
  return u32(b, at) * 2 ** 32 + u32(b, at + 4);
}

function fourcc(b: Uint8Array, at: number): string {
  return String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
}

/** A reader that answers from one first chunk when it can (the file's head is read once). */
function cachedReader(read: RangeReader): RangeReader {
  let head: Promise<Uint8Array> | null = null;
  return async (start, length) => {
    if (start + length <= FIRST_READ_BYTES) {
      head ??= read(0, FIRST_READ_BYTES);
      const h = await head;
      return h.subarray(start, Math.min(h.length, start + length));
    }
    return read(start, length);
  };
}

type Box = { type: string; start: number; size: number; header: number };

/** The box whose header starts at `at`, or null when it can't be read or makes no sense. */
async function boxAt(read: RangeReader, at: number, end: number): Promise<Box | null> {
  if (at + 8 > end) return null;
  const h = await read(at, 16);
  if (h.length < 8) return null;
  const size32 = u32(h, 0);
  const type = fourcc(h, 4);
  let size: number;
  let header = 8;
  if (size32 === 1) {
    if (h.length < 16) return null;
    size = u64(h, 8);
    header = 16;
  } else if (size32 === 0) {
    size = end - at; // to the end of the file (or of the parent)
  } else {
    size = size32;
  }
  if (size < header || at + size > end || !/^[\x20-\x7e]{4}$/.test(type)) return null;
  return { type, start: at, size, header };
}

/** The first child of type `want` between `from` and `to`, or null. */
async function findBox(
  read: RangeReader,
  from: number,
  to: number,
  want: string,
): Promise<Box | null> {
  let at = from;
  for (let i = 0; i < MAX_BOXES && at < to; i++) {
    const box = await boxAt(read, at, to);
    if (!box) return null;
    if (box.type === want) return box;
    at += box.size;
  }
  return null;
}

/**
 * The movie's length in milliseconds from its mvhd box, or null when the file isn't a readable MP4
 * or QuickTime file, or doesn't say (a zero timescale, an "unknown" duration).
 */
export async function mp4DurationMs(read: RangeReader, fileSize: number): Promise<number | null> {
  if (!Number.isFinite(fileSize) || fileSize < 16) return null;
  const r = cachedReader(read);
  try {
    const moov = await findBox(r, 0, fileSize, "moov");
    if (!moov) return null;
    const mvhd = await findBox(r, moov.start + moov.header, moov.start + moov.size, "mvhd");
    if (!mvhd) return null;
    const body = await r(mvhd.start + mvhd.header, 32);
    if (body.length < 20) return null;
    const version = body[0];
    let timescale: number;
    let duration: number;
    if (version === 1) {
      if (body.length < 32) return null;
      timescale = u32(body, 20);
      duration = u64(body, 24);
      if (u32(body, 24) === 0xffffffff && u32(body, 28) === 0xffffffff) return null;
    } else if (version === 0) {
      timescale = u32(body, 12);
      duration = u32(body, 16);
      if (duration === 0xffffffff) return null;
    } else {
      return null;
    }
    if (!timescale || !duration) return null;
    const ms = Math.round((duration * 1000) / timescale);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  } catch {
    return null;
  }
}

/** Whether a file's first bytes are an MP4 / QuickTime file ("ftyp" at byte 4). */
export function looksLikeMp4(head: Uint8Array): boolean {
  return head.length >= 12 && fourcc(head, 4) === "ftyp";
}

/**
 * A RangeReader over HTTP (a short-lived signed URL). A server that ignores the Range header answers
 * 200 with the whole file: from the start, the first bytes are read and the rest cancelled; anywhere
 * else it fails (never a whole video streamed into the Worker).
 */
export function httpRangeReader(url: string, fetchImpl: typeof fetch = fetch): RangeReader {
  return async (start, length) => {
    const res = await fetchImpl(url, {
      headers: { Range: `bytes=${start}-${start + length - 1}` },
    });
    if (res.status === 416) return new Uint8Array(0);
    if (!res.body || !(res.status === 206 || (res.status === 200 && start === 0))) {
      await res.body?.cancel().catch(() => {});
      throw new Error("range read refused");
    }
    const reader = res.body.getReader();
    const out = new Uint8Array(length);
    let got = 0;
    try {
      while (got < length) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const take = Math.min(value.length, length - got);
        out.set(value.subarray(0, take), got);
        got += take;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return out.subarray(0, got);
  };
}
