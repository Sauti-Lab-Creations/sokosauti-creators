// The copy path's mediabunny side (create-v3 5.7, 5.11; src/lib/create/videoCopy.ts) on real
// H.264 clips (tests/create/fixtures/video, made by its README's commands), in node posing as
// Chromium, the TWA's engine: there mediabunny counts an H.264 recovery-point I-frame as a delta
// frame although the MP4 marks it sync. The support check lists only the keyframes a copy can
// start on; a cut whose copy would start elsewhere, or would carry no picture, fails closed.
import { readFileSync } from "node:fs";
import { BufferTarget, EncodedPacketSink, Mp4OutputFormat, Output } from "mediabunny";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  START_SLACK_S,
  Unsupported,
  checkCopy,
  copyStart,
  firstVideoAt,
  openInput,
  prepareCopy,
  probeInput,
  type Cut,
} from "../../src/lib/create/videoCopy";
import { KEYFRAME_LIMIT } from "../../src/lib/create/videoEdit";

const clip = (name: string) =>
  new Blob([readFileSync(new URL(`./fixtures/video/${name}`, import.meta.url))], {
    type: "video/mp4",
  });

// Six seconds at 10 fps with sound. closed-gop: an IDR every second. open-gop: one IDR, then a
// recovery-point I-frame every second (all six marked sync). mixed-gop: open GOPs with IDRs at 0
// and 3 s. late-video: an IDR every second, the picture starting 0.3 s after the sound.
const CLOSED = "closed-gop.mp4";
const OPEN = "open-gop.mp4";
const MIXED = "mixed-gop.mp4";
const LATE = "late-video.mp4";

beforeAll(() => {
  // mediabunny reads the engine once, from navigator, the first time it needs to know.
  vi.stubGlobal("navigator", {
    vendor: "Google Inc.",
    userAgent:
      "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36",
  });
});

async function probe(name: string) {
  const input = openInput(clip(name));
  try {
    return await probeInput(input, KEYFRAME_LIMIT);
  } finally {
    input.dispose();
  }
}

async function start(name: string, at: number | null, mute = false) {
  const input = openInput(clip(name));
  try {
    return await copyStart(input, at, mute);
  } finally {
    input.dispose();
  }
}

/** The worker's copy, written to memory instead of OPFS. Throws as the worker would. */
async function copy(name: string, cut: Cut): Promise<Blob> {
  const input = openInput(clip(name));
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "fragmented" }), target });
  try {
    const { conversion, lead } = await prepareCopy(input, output, cut);
    await conversion.execute();
    const file = new Blob([target.buffer!], { type: "video/mp4" });
    await checkCopy(file, lead);
    return file;
  } finally {
    input.dispose();
  }
}

/** The tracks a written copy holds, with each one's first time and packet count. */
async function tracksOf(file: Blob) {
  const input = openInput(file);
  try {
    const out: Record<string, { first: number; packets: number }> = {};
    for (const t of await input.getTracks()) {
      let packets = 0;
      for await (const _ of new EncodedPacketSink(t).packets(undefined, undefined, {
        metadataOnly: true,
      })) {
        packets++;
      }
      out[t.type] = { first: await t.getFirstTimestamp(), packets };
    }
    return out;
  } finally {
    input.dispose();
  }
}

describe("the support check's keyframes", () => {
  it("lists only the frames a copy can start on, not every frame the file marks sync", async () => {
    expect((await probe(CLOSED)).keyframes).toEqual([0, 1, 2, 3, 4, 5]);
    // The open-GOP clip marks six frames sync; only its first is a real keyframe.
    expect((await probe(OPEN)).keyframes).toEqual([0]);
    expect((await probe(MIXED)).keyframes).toEqual([0, 3]);
    expect((await probe(LATE)).keyframes.map((k) => Math.round(k * 10) / 10)).toEqual([
      0.3, 1.3, 2.3, 3.3, 4.3, 5.3,
    ]);
  });

  it("still answers the length and the sound", async () => {
    const facts = await probe(MIXED);
    expect(facts.hasAudio).toBe(true);
    expect(facts.duration).toBeGreaterThan(5.9);
    expect(facts.duration).toBeLessThan(6.2);
  });
});

describe("where a cut starts", () => {
  it("on a keyframe it was shown, the copy starts right there", async () => {
    expect((await start(CLOSED, 2)).lead).toBe(0);
    expect((await start(MIXED, 3)).lead).toBe(0);
    // The trim keeps thousandths; a start a hair off its keyframe is the same cut.
    expect((await start(MIXED, 2.9996)).lead).toBeLessThanOrEqual(START_SLACK_S);
  });

  it("refuses a start the copy can't use instead of starting later or with no picture", async () => {
    // open-gop: no keyframe after 0, so a copy from 2 s would hold sound and no picture.
    await expect(start(OPEN, 2)).rejects.toBeInstanceOf(Unsupported);
    // mixed-gop: a copy from 2 s would really start at 3 s, the next IDR.
    await expect(start(MIXED, 2)).rejects.toThrow("The start isn't a clean cut");
    // A start between two keyframes of a closed-GOP clip is refused too (the panel never sends one).
    await expect(start(CLOSED, 2.5)).rejects.toBeInstanceOf(Unsupported);
  });

  it("from before the picture's first frame, starts on it: no picture is lost", async () => {
    expect((await start(LATE, 0)).lead).toBeCloseTo(0.3, 3);
    // Sound off alone (nothing cut) starts the copy at the picture's first frame.
    expect((await start(LATE, null, true)).lead).toBe(0);
    expect((await start(CLOSED, null, true)).lead).toBe(0);
  });
});

describe("the copy", () => {
  it("a clean cut keeps picture and sound from its start", async () => {
    const out = await tracksOf(await copy(MIXED, { start: 3, end: 5, mute: false }));
    // About 2 s at 10 fps ("shrink" stops at the first packet past the end, in decode order).
    expect(out.video!.first).toBe(0);
    expect(out.video!.packets).toBeGreaterThanOrEqual(18);
    expect(out.audio!.packets).toBeGreaterThan(0);
    const muted = await tracksOf(await copy(CLOSED, { start: 1, end: 4, mute: true }));
    expect(Object.keys(muted)).toEqual(["video"]);
    expect(muted.video!.packets).toBeGreaterThanOrEqual(28);
  });

  it("a cut before a late picture keeps the sound before it and the picture from its first frame", async () => {
    const out = await tracksOf(await copy(LATE, { start: 0, end: 3, mute: false }));
    expect(out.video!.first).toBeCloseTo(0.3, 3);
    expect(out.audio!.first).toBe(0);
  });

  it("fails closed on the open-GOP cut that used to post sound with no picture", async () => {
    await expect(copy(OPEN, { start: 2, end: 4, mute: false })).rejects.toBeInstanceOf(Unsupported);
    await expect(copy(MIXED, { start: 2, end: 4, mute: false })).rejects.toBeInstanceOf(
      Unsupported,
    );
  });

  it("reads back what was written: a copy with no picture, or starting late, is never posted", async () => {
    // What the Conversion alone made of the open-GOP cut: it said both tracks were kept.
    const input = openInput(clip(OPEN));
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "fragmented" }), target });
    const { Conversion } = await import("mediabunny");
    const conversion = await Conversion.init({
      input,
      output,
      trim: { start: 2, end: 4 },
      video: {},
      audio: {},
      copy: { mode: "forced", boundaryPolicy: "shrink" },
      showWarnings: false,
    });
    expect(conversion.isValid).toBe(true);
    expect(conversion.utilizedTracks.map((t) => t.type).sort()).toEqual(["audio", "video"]);
    await conversion.execute();
    input.dispose();
    const file = new Blob([target.buffer!], { type: "video/mp4" });
    expect(await firstVideoAt(file)).toBeNull();
    await expect(checkCopy(file, 0)).rejects.toThrow("The copy has no picture");
    // A copy whose picture starts a second after its cut.
    const late = await copy(LATE, { start: 0, end: 3, mute: false });
    await expect(checkCopy(late, 0)).rejects.toThrow("The copy starts later than its cut");
  });
});
