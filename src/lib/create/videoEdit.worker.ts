// The video edit worker (create-v3 5.11, VIDEO_TRIM): the only code that imports mediabunny, so its
// ~200 kB stay in this chunk. Loaded by videoEdit.ts when a composer has a video (the support check
// in idle time) and at Post with a trim or Sound off.
//
// - "probe": OPFS takes a 1-byte write, mediabunny opens the MP4 or MOV, its video track (and
//   sound, if any) can be copied into an MP4, and the keyframe times (at most 2,000).
// - "trim": a copy-only Conversion (no decoding, no encoding) of the range, with the start on a
//   keyframe (`boundaryPolicy: "shrink"`: nothing outside the range is ever written) and the sound
//   dropped when muted, into `create-edits/{name}` through a StreamTarget on createWritable(), in
//   16 MiB chunks, as a fragmented MP4 (written in order: memory stays flat). Fails closed when
//   the video, or sound that should stay, can't be copied. A failure or a cancel deletes the file.
import {
  BlobSource,
  Conversion,
  EncodedPacketSink,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  StreamTarget,
} from "mediabunny";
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
};

/** Progress goes out at most this often. */
const PROGRESS_MS = 100;

/** Conversions running now, by request id, so a cancel reaches them. */
const running = new Map<number, Conversion>();
/** Cancels that arrived before their conversion started. */
const cancelled = new Set<number>();

class Unsupported extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Unsupported";
  }
}

function openInput(file: Blob): Input {
  return new Input({ source: new BlobSource(file), formats: [MP4, QTFF] });
}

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
    if (!(await input.canRead())) throw new Unsupported("Not an MP4 or MOV this can read");
    const mp4 = new Mp4OutputFormat();
    const video = await input.getPrimaryVideoTrack();
    const codec = video ? await video.getCodec() : null;
    if (!video || !codec || !mp4.getSupportedVideoCodecs().includes(codec)) {
      throw new Unsupported("No video track that can be copied");
    }
    const audio = await input.getPrimaryAudioTrack();
    const audioCodec = audio ? await audio.getCodec() : null;
    if (audio && (!audioCodec || !mp4.getSupportedAudioCodecs().includes(audioCodec))) {
      // Its sound couldn't be kept in a trim, and a trim never drops sound by itself.
      throw new Unsupported("Sound that can't be copied");
    }
    const sink = new EncodedPacketSink(video);
    const keyframes: number[] = [];
    let p = await sink.getFirstKeyPacket({ metadataOnly: true });
    while (p && keyframes.length < KEYFRAME_LIMIT) {
      keyframes.push(p.timestamp);
      p = await sink.getNextKeyPacket(p, { metadataOnly: true });
    }
    if (!keyframes.length) throw new Unsupported("No keyframes");
    keyframes.sort((a, b) => a - b);
    const duration = await input.computeDuration();
    return { duration, keyframes, hasAudio: !!audio };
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
    const conversion = await Conversion.init({
      input,
      output,
      ...(req.start !== null && req.end !== null
        ? { trim: { start: req.start, end: req.end } }
        : {}),
      video: {},
      audio: req.mute ? { discard: true } : {},
      // Copy only: the start is the keyframe the creator was shown, and "shrink" never lets a
      // frame from outside the range in.
      copy: { mode: "forced", boundaryPolicy: "shrink" },
      showWarnings: false,
    });
    const kept = conversion.utilizedTracks.map((t) => t.type);
    if (!conversion.isValid || !kept.includes("video")) {
      throw new Unsupported("The video can't be copied");
    }
    // Sound that should stay and can't be copied fails the trim: it is never dropped quietly.
    if (!req.mute && (await input.getPrimaryAudioTrack()) && !kept.includes("audio")) {
      throw new Unsupported("The sound can't be copied");
    }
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
    done = true;
    const file = await handle.getFile();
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
