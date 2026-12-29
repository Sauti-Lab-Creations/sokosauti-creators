// The video edit worker (create-v3 5.11, VIDEO_TRIM): mediabunny is imported only here and in
// videoCopy.ts (which only this worker imports), so its ~200 kB stay in this chunk. Loaded by
// videoEdit.ts when a composer has a video (the support check in idle time) and at Post with a
// trim or Sound off.
//
// - "probe": OPFS takes a 1-byte write, mediabunny opens the MP4 or MOV, its video track (and
//   sound, if any) can be copied into an MP4, and the times a copy can start at (verified
//   keyframes, at most 2,000; videoCopy.ts says why the file's own sync flags aren't enough).
// - "trim": a copy-only Conversion (no decoding, no encoding) of the range, with the start on a
//   keyframe (`boundaryPolicy: "shrink"`: nothing outside the range is ever written) and the sound
//   dropped when muted, into `create-edits/{name}` through a StreamTarget on createWritable(), in
//   16 MiB chunks, as a fragmented MP4 (written in order: memory stays flat). Fails closed when
//   the video, or sound that should stay, can't be copied, when the copy wouldn't start where the
//   creator was shown, and when the written copy doesn't start with picture there. A failure or a
//   cancel deletes the file.
import { Mp4OutputFormat, Output, StreamTarget, type Conversion } from "mediabunny";
import { Unsupported, checkCopy, openInput, prepareCopy, probeInput } from "./videoCopy";
import {
  EDIT_CHUNK_BYTES,
  EDIT_DIR,
  KEYFRAME_LIMIT,
  editErrorCode,
  type EditReply,
  type EditRequest,
  type VideoFacts,
} from "./videoEdit";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<EditRequest>) => void) | null;
  postMessage(reply: EditReply): void;
  mediabunnyNotice?: string;
};

/**
 * mediabunny's notice (MPL-2.0 section 3.2, as NOTICE says): this chunk is served publicly and
 * carries mediabunny's code in minified form, and the build drops every comment (Vite's esbuild
 * `legalComments: "none"`, which removes mediabunny's own licence headers). So the chunk keeps
 * the licence and where the source is as a string. The version is package.json's pin
 * (tests/create/videoTrimLibrary.test.ts).
 */
scope.mediabunnyNotice =
  "mediabunny 1.61.6, Copyright (c) Vanilagy and the mediabunny contributors. " +
  "Mozilla Public License 2.0 (MPL-2.0), https://mozilla.org/MPL/2.0/. Used unmodified. " +
  "Source: https://github.com/Vanilagy/mediabunny and the npm package mediabunny@1.61.6.";

/** Progress goes out at most this often. */
const PROGRESS_MS = 100;

/** Conversions running now, by request id, so a cancel reaches them. */
const running = new Map<number, Conversion>();
/** Cancels that arrived before their conversion started. */
const cancelled = new Set<number>();

async function editsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return await root.getDirectoryHandle(EDIT_DIR, { create: true });
}

/** A 1-byte write through createWritable and back out: OPFS really works here. */
async function storageWorks(): Promise<boolean> {
  try {
    const dir = await editsDir();
    const handle = await dir.getFileHandle(".probe", { create: true });
    const w = await handle.createWritable();
    await w.write(new Uint8Array([1]));
    await w.close();
    await dir.removeEntry(".probe");
    return true;
  } catch {
    return false;
  }
}

async function probe(file: Blob): Promise<VideoFacts> {
  const input = openInput(file);
  try {
    return await probeInput(input, KEYFRAME_LIMIT);
  } finally {
    input.dispose();
  }
}

async function trim(req: Extract<EditRequest, { type: "trim" }>): Promise<number> {
  const dir = await editsDir();
  const handle = await dir.getFileHandle(req.name, { create: true });
  const writable = await handle.createWritable();
  const input = openInput(req.file);
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "fragmented" }),
    target: new StreamTarget(writable, { chunked: true, chunkSize: EDIT_CHUNK_BYTES }),
  });
  let done = false;
  try {
    // Checked before anything is written: where the copy will really start, and what it keeps.
    const { conversion, lead } = await prepareCopy(input, output, req);
    let last = 0;
    conversion.onProgress = (fraction) => {
      const now = performance.now();
      if (now - last < PROGRESS_MS && fraction < 1) return;
      last = now;
      scope.postMessage({ id: req.id, type: "progress", fraction });
    };
    running.set(req.id, conversion);
    if (cancelled.has(req.id)) await conversion.cancel();
    await conversion.execute();
    // What was written starts with picture where the creator was shown, or it isn't posted.
    const file = await handle.getFile();
    await checkCopy(file, lead);
    done = true;
    return file.size;
  } finally {
    running.delete(req.id);
    cancelled.delete(req.id);
    input.dispose();
    if (!done) {
      // Nothing half made is left behind: the stream is closed (or dropped), then the file goes.
      await output.cancel().catch(() => {});
      await writable.abort().catch(() => {});
      await dir.removeEntry(req.name).catch(() => {});
    }
  }
}

function isCancel(e: unknown): boolean {
  const name = e && typeof e === "object" ? (e as { name?: unknown }).name : null;
  return name === "ConversionCanceledError" || name === "AbortError";
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

scope.onmessage = (e) => {
  const req = e.data;
  if (req.type === "cancel") {
    const c = running.get(req.id);
    if (c) void c.cancel().catch(() => {});
    else cancelled.add(req.id);
    return;
  }
  if (req.type === "probe") {
    void (async () => {
      if (!(await storageWorks())) {
        scope.postMessage({ id: req.id, type: "error", code: "noStorage" });
        return;
      }
      try {
        scope.postMessage({ id: req.id, type: "probed", facts: await probe(req.file) });
      } catch (err) {
        scope.postMessage({
          id: req.id,
          type: "error",
          code: "unsupported",
          message: messageOf(err),
        });
      }
    })();
    return;
  }
  void trim(req).then(
    (bytes) => scope.postMessage({ id: req.id, type: "trimmed", bytes }),
    (err: unknown) => {
      if (isCancel(err) || cancelled.has(req.id)) {
        scope.postMessage({ id: req.id, type: "error", code: "canceled" });
        return;
      }
      const code = err instanceof Unsupported ? "edit_failed" : editErrorCode(err);
      scope.postMessage({ id: req.id, type: "error", code, message: messageOf(err) });
    },
  );
};
