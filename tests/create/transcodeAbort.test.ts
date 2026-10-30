// Stopping the background encode (src/lib/transcode-video.ts, spec 5.9): when the create flow opens
// or a post starts uploading, `abortTranscode()` terminates ffmpeg, the encode rejects with an
// AbortError (not a failure, and never the slow fallback), the lock is released, and the next
// encode loads a fresh core. ffmpeg.wasm is faked: nothing is fetched.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ffmpeg = vi.hoisted(() => {
  type Pending = { reject: (e: unknown) => void };
  const state = {
    instances: [] as unknown[],
    /** exec: "ok" finishes at once, "hang" waits until terminated. */
    exec: "ok" as "ok" | "hang",
    /** load: "ok" resolves at once, "hang" waits until released. */
    load: "ok" as "ok" | "hang",
    releaseLoad: null as null | (() => void),
    /** What exec reports through on("progress") before it finishes. */
    progress: [] as number[],
  };
  class FakeFFmpeg {
    terminated = false;
    pending: Pending[] = [];
    constructor() {
      state.instances.push(this);
    }
    load() {
      if (state.load === "ok") return Promise.resolve(true);
      return new Promise((resolve) => {
        state.releaseLoad = () => resolve(true);
      });
    }
    writeFile() {
      return Promise.resolve(true);
    }
    listeners = new Set<(e: { progress: number }) => void>();
    exec() {
      for (const p of state.progress) this.listeners.forEach((l) => l({ progress: p }));
      if (state.exec === "ok") return Promise.resolve(0);
      return new Promise((_resolve, reject) => this.pending.push({ reject }));
    }
    readFile() {
      return Promise.resolve(new Uint8Array(4096));
    }
    deleteFile() {
      return Promise.resolve(true);
    }
    on(_event: string, l: (e: { progress: number }) => void) {
      this.listeners.add(l);
    }
    off(_event: string, l: (e: { progress: number }) => void) {
      this.listeners.delete(l);
    }
    terminate() {
      this.terminated = true;
      this.pending.splice(0).forEach((p) => p.reject(new Error("called FFmpeg.terminate()")));
    }
  }
  return { state, FakeFFmpeg };
});

vi.mock("@ffmpeg/ffmpeg", () => ({ FFmpeg: ffmpeg.FakeFFmpeg }));
vi.mock("@ffmpeg/util", () => ({
  toBlobURL: async (url: string) => `blob:${url}`,
  fetchFile: async () => new Uint8Array(16),
}));

const { abortTranscode, isTranscodeAbort, shouldTranscode, transcodeToMp4 } =
  await import("../../src/lib/transcode-video");
const { MAX_VIDEO_BYTES } = await import("../../src/lib/media/limits");

const clip = () => new File([new Uint8Array(64)], "clip.mov", { type: "video/quicktime" });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  abortTranscode();
  ffmpeg.state.instances.length = 0;
  ffmpeg.state.exec = "ok";
  ffmpeg.state.load = "ok";
  ffmpeg.state.releaseLoad = null;
  ffmpeg.state.progress = [];
});

describe("stopping the background encode", () => {
  it("an encode stopped midway rejects with an AbortError, and ffmpeg is terminated", async () => {
    ffmpeg.state.exec = "hang";
    const encode = transcodeToMp4(clip());
    await flush();
    abortTranscode();
    const err = await encode.catch((e: unknown) => e);
    expect(isTranscodeAbort(err)).toBe(true);
    expect(ffmpeg.state.instances).toHaveLength(1);
    expect((ffmpeg.state.instances[0] as { terminated: boolean }).terminated).toBe(true);
  });

  it("the lock is released and the next encode loads a fresh core", async () => {
    ffmpeg.state.exec = "hang";
    const stopped = transcodeToMp4(clip());
    await flush();
    abortTranscode();
    await stopped.catch(() => undefined);

    ffmpeg.state.exec = "ok";
    const out = await transcodeToMp4(clip());
    expect(out.type).toBe("video/mp4");
    expect(out.name).toBe("clip.mp4");
    expect(ffmpeg.state.instances).toHaveLength(2);
  });

  it("a core that finishes loading after the stop is not kept", async () => {
    ffmpeg.state.load = "hang";
    const encode = transcodeToMp4(clip());
    await flush();
    abortTranscode();
    ffmpeg.state.releaseLoad?.();
    const err = await encode.catch((e: unknown) => e);
    expect(isTranscodeAbort(err)).toBe(true);
    expect((ffmpeg.state.instances[0] as { terminated: boolean }).terminated).toBe(true);

    ffmpeg.state.load = "ok";
    await transcodeToMp4(clip());
    expect(ffmpeg.state.instances).toHaveLength(2);
  });

  it("stopping with nothing running changes nothing", async () => {
    abortTranscode();
    const out = await transcodeToMp4(clip());
    expect(out.size).toBe(4096);
  });

  it("an aborted fetch counts as stopped too; other errors don't", () => {
    const fetchAbort = Object.assign(new Error("aborted"), { name: "AbortError" });
    expect(isTranscodeAbort(fetchAbort)).toBe(true);
    expect(isTranscodeAbort(new Error("fetch 500"))).toBe(false);
    expect(isTranscodeAbort(null)).toBe(false);
  });

  it("videos over the shared upload limit are not processed on the phone", () => {
    const big = { name: "big.mp4", type: "video/mp4", size: MAX_VIDEO_BYTES + 1 } as File;
    const ok = { name: "ok.mp4", type: "video/mp4", size: MAX_VIDEO_BYTES } as File;
    expect(shouldTranscode(big)).toBe(false);
    expect(shouldTranscode(ok)).toBe(true);
  });
});

describe("where an encode is (create-v3 4 item 4)", () => {
  it("reports the core load, then the fast path's own ffmpeg progress, and lets go of it", async () => {
    ffmpeg.state.progress = [0.25, -1, 0.75, 1.4];
    const stages: unknown[] = [];
    await transcodeToMp4(clip(), undefined, (s) => stages.push(s));
    expect(stages).toEqual([
      { stage: "core" },
      { stage: "encode", fraction: null },
      { stage: "encode", fraction: 0.25 },
      { stage: "encode", fraction: 0.75 },
      { stage: "encode", fraction: 1 },
    ]);
    const ff = ffmpeg.state.instances[0] as { listeners: Set<unknown> };
    expect(ff.listeners.size).toBe(0);
  });
});
