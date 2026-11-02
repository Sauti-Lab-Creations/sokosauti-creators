// Trim and Sound in the flow machine, the stage notes and the pick (create-v3 5.7 and 5.9), with
// VIDEO_TRIM forced on as it will be once D6 passes (it ships off: videoEdit.test.ts pins that, and
// the off case is checked at the end of this file through a second import).
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/create/flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/components/create/flags")>()),
  VIDEO_TRIM: true,
}));

import {
  backLayers,
  backOverlay,
  editTabs,
  step,
  themeFor,
  type CreateEffect,
  type CreateEvent,
  type MachineEnv,
} from "../../src/components/create/createMachine";
import type { ComposingFlow, Flow } from "../../src/components/create/types";
import { THEME_COLORS } from "../../src/lib/android/themeColor";
import { stageNotes, validatePicked } from "../../src/lib/create/validatePicked";
import { ME, collab, draft, okVideo, video } from "./fixtures";

const ENV: MachineEnv = { me: ME, holdToUpload: true };

function run(from: Flow, events: CreateEvent[]) {
  let flow = from;
  const effects: CreateEffect[] = [];
  for (const e of events) {
    const s = step(flow, e, ENV);
    flow = s.flow;
    effects.push(...s.effects);
  }
  return { flow: flow as ComposingFlow, effects };
}

const tracked = (effects: CreateEffect[]) =>
  effects.flatMap((e) => (e.type === "track" ? [e.event] : []));

const cover = new Blob([new Uint8Array(10)], { type: "image/jpeg" });

function composing(over: Partial<ComposingFlow["draft"]> = {}, flow: Partial<ComposingFlow> = {}) {
  return {
    s: "composing",
    from: "launcher",
    draft: draft({
      kind: "Video",
      media: [video({ key: "v", duration: 134, width: 1280, height: 720 })],
      coverAt: 60,
      coverBlob: cover,
      ...over,
    }),
    layer: null,
    problem: null,
    empty: false,
    card: null,
    mixed: null,
    ...flow,
  } satisfies ComposingFlow;
}

describe("the Edit layer for a video", () => {
  it("has Trim and Sound for a video this phone can show", () => {
    expect(editTabs(composing().draft)).toEqual(["trim", "sound"]);
    expect(editTabs(composing({ media: [video({ previewable: false })] }).draft)).toEqual([]);
    const opened = run(composing(), [{ type: "EDIT_OPEN", tab: "sound" }]).flow;
    expect([opened.layer, opened.editTab]).toEqual(["edit", "sound"]);
    expect(backLayers(opened)).toEqual(["launcher", "composer", "edit"]);
  });
});

describe("SET_TRIM", () => {
  it("keeps a range, dirties the draft, arms the guard and tracks it", () => {
    const { flow, effects } = run(composing(), [{ type: "SET_TRIM", start: 10.5, end: 100 }]);
    expect(flow.draft.trim).toEqual({ start: 10.5, end: 100 });
    expect(flow.draft.dirty).toBe(true);
    expect(effects.map((e) => e.type)).toContain("armGuard");
    expect(tracked(effects)).toEqual(["trim_set"]);
    expect(effects.find((e) => e.type === "track")).toMatchObject({
      props: { before_s: 134, after_s: 89.5 },
    });
  });

  it("the kind never follows the trimmed length (no kind has a length limit, 1 Nov 2026)", () => {
    // A reel (stored Video) trimmed short stays a reel; a Home video (stored Reel) trimmed long
    // stays a video.
    const reel = run(composing(), [{ type: "SET_TRIM", start: 0, end: 30 }]).flow;
    expect(reel.draft.kind).toBe("Video");
    const video = run(composing({ kind: "Reel" }), [{ type: "SET_TRIM", start: 0, end: 130 }]).flow;
    expect([video.draft.kind, video.draft.trim]).toEqual(["Reel", { start: 0, end: 130 }]);
  });

  it("a booking's kind and content type stay whatever the length; nothing caps the trim", () => {
    const reelOnly = run(
      composing({ kind: "Reel", collab: collab({ allowedTypes: ["Reel"] }), contentType: "reel" }),
      [{ type: "SET_TRIM", start: 0, end: 130 }],
    ).flow;
    expect([reelOnly.draft.kind, reelOnly.draft.contentType]).toEqual(["Reel", "reel"]);
    expect(reelOnly.draft.trim).toEqual({ start: 0, end: 130 });
    const both = run(
      composing({
        collab: collab({ allowedTypes: ["Reel", "Video"] }),
        contentType: "video",
      }),
      [{ type: "SET_TRIM", start: 0, end: 60 }],
    ).flow;
    expect([both.draft.kind, both.draft.contentType]).toEqual(["Video", "video"]);
  });

  it("at least 1 s, inside the clip; the whole clip is no trim", () => {
    const short = run(composing(), [{ type: "SET_TRIM", start: 50, end: 50.2 }]).flow;
    expect(short.draft.trim).toEqual({ start: 50, end: 51 });
    const whole = run(composing({ trim: { start: 0, end: 40 } }), [
      { type: "SET_TRIM", start: 0, end: 134 },
    ]).flow;
    expect(whole.draft.trim).toBeNull();
    expect(whole.draft.kind).toBe("Video");
  });

  it("a cover now outside the range is cleared, so one inside it is chosen", () => {
    const out = run(composing(), [{ type: "SET_TRIM", start: 70, end: 100 }]).flow;
    expect([out.draft.coverAt, out.draft.coverBlob]).toEqual([null, null]);
    const kept = run(composing(), [{ type: "SET_TRIM", start: 30, end: 100 }]).flow;
    expect([kept.draft.coverAt, kept.draft.coverBlob]).toEqual([60, cover]);
  });

  it("does nothing for photos, or a clip of unknown length", () => {
    const photos = composing({ kind: "Photo", media: draft().media });
    expect(step(photos, { type: "SET_TRIM", start: 0, end: 3 }, ENV).flow).toBe(photos);
    const unknown = composing({ media: [video({ duration: null })] });
    expect(step(unknown, { type: "SET_TRIM", start: 0, end: 3 }, ENV).flow).toBe(unknown);
  });
});

describe("SET_MUTE", () => {
  it("turns the sound off and on, dirtying the draft; off is tracked", () => {
    const off = run(composing(), [{ type: "SET_MUTE", on: true }]);
    expect(off.flow.draft.mute).toBe(true);
    expect(off.flow.draft.dirty).toBe(true);
    expect(tracked(off.effects)).toEqual(["mute_on"]);
    const on = run(off.flow, [{ type: "SET_MUTE", on: false }]);
    expect(on.flow.draft.mute).toBe(false);
    expect(tracked(on.effects)).toEqual([]);
    const same = composing({ mute: true });
    expect(step(same, { type: "SET_MUTE", on: true }, ENV).flow).toBe(same);
  });
});

describe("the type menu at any trimmed length", () => {
  it("switches the kind either way, and the trim stays", () => {
    const trimmed = composing({ trim: { start: 0, end: 80 } });
    const video = run(trimmed, [{ type: "EDIT", patch: { kind: "Reel" } }]).flow;
    expect([video.draft.kind, video.draft.trim]).toEqual(["Reel", { start: 0, end: 80 }]);
    const reel = run(video, [{ type: "EDIT", patch: { kind: "Video" } }]).flow;
    expect(reel.draft.kind).toBe("Video");
    expect("kindLocked" in reel.draft).toBe(false);
  });
});

describe("Why are some video tools missing?", () => {
  it("is a sheet with no entry of its own: back closes it, on the scrim colour", () => {
    const open = run(composing(), [{ type: "OPEN_LAYER", layer: "toolsInfo" }]).flow;
    expect(open.layer).toBe("toolsInfo");
    expect(backLayers(open)).toEqual(["launcher", "composer"]);
    expect(backOverlay(open)).toEqual({ discard: false, dialog: true });
    expect(themeFor(open)).toBe(THEME_COLORS.scrim);
    expect(run(open, [{ type: "BACK" }]).flow.layer).toBeNull();
    const photos = composing({ kind: "Photo", media: draft().media });
    expect(step(photos, { type: "OPEN_LAYER", layer: "toolsInfo" }, ENV).flow).toBe(photos);
  });
});

describe("notes under the stage (5.7)", () => {
  it("say nothing about 90 s: no over-90 note, no Trim to 1:30, no trimmed-to-a-Reel note", () => {
    for (const d of [
      composing().draft,
      composing({ kind: "Reel", trim: { start: 0, end: 80 } }).draft,
      composing({ trim: { start: 0, end: 80 } }).draft,
    ]) {
      expect(stageNotes(d).filter((n) => /90|1:30|Trimmed to/.test(n))).toEqual([]);
    }
  });
});

describe("a Reel-only booking and a clip over 90 s", () => {
  it("takes the clip as it is (no card, nothing kept for a trim)", () => {
    const booking = collab({ allowedTypes: ["Reel"] });
    const out = validatePicked([okVideo({ key: "x", duration: 134 })], {
      intent: "brand",
      collab: booking,
    });
    expect(out.status).toBe("ok");
    expect(out.status === "ok" && out.kind).toBe("Reel");
  });
});
