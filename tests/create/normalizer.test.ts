// The quiet normaliser (create-v3 section 4): honest progress over the four stages, never "0 %"
// while work happens (src/lib/normalizeProgress.ts); the size cap from the header before anything is
// read; and what the worker shows, with Pause (src/lib/normalizerCurrent.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  contentLength,
  headSize,
  normProgress,
  readBody,
  sameProgress,
} from "../../src/lib/normalizeProgress";
import {
  NORMALIZER_PAUSED_KEY,
  abortNormalizerFor,
  normalizerCurrentPostId,
  normalizerPaused,
  normalizerStatus,
  pauseNormalizer,
  setNormalizerCurrent,
  setNormalizerStatus,
  subscribeNormalizerStatus,
} from "../../src/lib/normalizerCurrent";

/** A response whose body arrives in `chunks`, with the Content-Length given (or none). */
function streamed(chunks: number[], length: number | null, type = "video/mp4") {
  const body = new ReadableStream<Uint8Array>({
    start(ctl) {
      for (const n of chunks) ctl.enqueue(new Uint8Array(n));
      ctl.close();
    },
  });
  const headers: Record<string, string> = { "content-type": type };
  if (length !== null) headers["content-length"] = String(length);
  return new Response(body, { headers });
}

describe("honest progress (4 item 4)", () => {
  it("maps each stage to its share of 0 to 100", () => {
    expect(normProgress("download", 0.5)).toEqual({
      stage: "download",
      pct: 15,
      indeterminate: false,
    });
    expect(normProgress("download", 1).pct).toBe(30);
    expect(normProgress("core", null)).toEqual({ stage: "core", pct: 30, indeterminate: true });
    expect(normProgress("encode", 0).pct).toBe(35);
    expect(normProgress("encode", 0.5).pct).toBe(65);
    expect(normProgress("encode", 1).pct).toBe(95);
    expect(normProgress("upload", null)).toEqual({ stage: "upload", pct: 95, indeterminate: true });
  });

  it("never shows 0 %: the start of the download without a measure has no number", () => {
    expect(normProgress("download", null)).toEqual({
      stage: "download",
      pct: null,
      indeterminate: true,
    });
    expect(normProgress("download", 0)).toEqual({
      stage: "download",
      pct: null,
      indeterminate: false,
    });
    expect(normProgress("download", 0.02).pct).toBeNull();
    expect(normProgress("download", 0.04).pct).toBe(1);
  });

  it("clamps what ffmpeg or a compressed body may report, and rounds down", () => {
    expect(normProgress("encode", 1.7).pct).toBe(95);
    expect(normProgress("encode", -0.2).pct).toBe(35);
    expect(normProgress("encode", Number.NaN)).toMatchObject({ pct: 35, indeterminate: true });
    expect(normProgress("download", 0.999).pct).toBe(29);
  });

  it("two readings are the same row when stage, number and bar match", () => {
    expect(sameProgress(normProgress("encode", 0.5), normProgress("encode", 0.501))).toBe(true);
    expect(sameProgress(normProgress("encode", 0.5), normProgress("encode", 0.52))).toBe(false);
    expect(sameProgress(normProgress("core", null), normProgress("download", 1))).toBe(false);
  });
});

describe("the download", () => {
  it("reads Content-Length, ignoring what isn't a size", () => {
    expect(contentLength(new Headers({ "content-length": "1234" }))).toBe(1234);
    expect(contentLength(new Headers())).toBeNull();
    expect(contentLength(new Headers({ "content-length": "abc" }))).toBeNull();
    expect(contentLength(new Headers({ "content-length": "-5" }))).toBeNull();
  });

  it("reports the share read against Content-Length and keeps the type", async () => {
    const seen: Array<number | null> = [];
    const out = await readBody(streamed([100, 100, 200], 400), 1000, (f) => seen.push(f));
    expect("blob" in out && out.blob.size).toBe(400);
    expect("blob" in out && out.blob.type).toBe("video/mp4");
    expect(seen).toEqual([0, 0.25, 0.5, 1]);
  });

  it("has no measure without Content-Length", async () => {
    const seen: Array<number | null> = [];
    const out = await readBody(streamed([10, 10], null), 1000, (f) => seen.push(f));
    expect("blob" in out && out.blob.size).toBe(20);
    expect(seen.every((f) => f === null)).toBe(true);
  });

  it("checks the cap from the header before reading anything", async () => {
    const seen: Array<number | null> = [];
    const out = await readBody(streamed([10], 5000), 1000, (f) => seen.push(f));
    expect(out).toEqual({ tooBig: 5000 });
    expect(seen).toEqual([]);
  });

  it("stops once more than the cap arrives, when the header understated it", async () => {
    const out = await readBody(streamed([600, 600, 600], 900), 1000, () => {});
    expect(out).toEqual({ tooBig: 1200 });
  });

  it("asks the size with HEAD; a failed or silent answer is unknown, a stop still stops", async () => {
    const calls: Array<string | undefined> = [];
    const ok = (async (_u: string, init?: RequestInit) => {
      calls.push(init?.method);
      return new Response(null, { headers: { "content-length": "777" } });
    }) as typeof fetch;
    const ctl = new AbortController();
    expect(await headSize("https://x/v.mp4", ctl.signal, ok)).toBe(777);
    expect(calls).toEqual(["HEAD"]);

    const silent = (async () => new Response(null)) as typeof fetch;
    expect(await headSize("u", ctl.signal, silent)).toBeNull();
    const missing = (async () => new Response(null, { status: 404 })) as typeof fetch;
    expect(await headSize("u", ctl.signal, missing)).toBeNull();
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    expect(await headSize("u", ctl.signal, offline)).toBeNull();

    const aborted = (async () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    }) as typeof fetch;
    await expect(headSize("u", ctl.signal, aborted)).rejects.toMatchObject({ name: "AbortError" });
  });
});

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe("what the normaliser shows, and Pause", () => {
  beforeEach(() => {
    vi.stubGlobal("sessionStorage", memoryStorage());
    setNormalizerStatus(null);
    setNormalizerCurrent(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("listeners hear real changes only", () => {
    const heard = vi.fn();
    const off = subscribeNormalizerStatus(heard);
    setNormalizerStatus({ mode: "own", progress: normProgress("encode", 0.5) });
    setNormalizerStatus({ mode: "own", progress: normProgress("encode", 0.501) });
    expect(heard).toHaveBeenCalledTimes(1);
    setNormalizerStatus({ mode: "community", progress: normProgress("encode", 0.501) });
    expect(heard).toHaveBeenCalledTimes(2);
    setNormalizerStatus(null);
    setNormalizerStatus(null);
    expect(heard).toHaveBeenCalledTimes(3);
    off();
    setNormalizerStatus({ mode: "own", progress: normProgress("core", null) });
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("Pause stops the attempt, clears the row and keeps the normaliser off this session", () => {
    const abort = vi.fn();
    setNormalizerCurrent({ postId: "p1", abort });
    setNormalizerStatus({ mode: "own", progress: normProgress("download", 0.4) });
    expect(normalizerPaused()).toBe(false);
    pauseNormalizer();
    expect(abort).toHaveBeenCalledTimes(1);
    expect(normalizerStatus()).toBeNull();
    expect(normalizerCurrentPostId()).toBeNull();
    expect(normalizerPaused()).toBe(true);
    expect(sessionStorage.getItem(NORMALIZER_PAUSED_KEY)).toBe("1");
  });

  it("a delete stops only the post it is working on", () => {
    const abort = vi.fn();
    setNormalizerCurrent({ postId: "p1", abort });
    expect(abortNormalizerFor("p2")).toBe(false);
    expect(abort).not.toHaveBeenCalled();
    expect(abortNormalizerFor("p1")).toBe(true);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(normalizerCurrentPostId()).toBeNull();
  });
});
