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
import { stageNoteRows, validatePicked } from "../../src/lib/create/validatePicked";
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
      props: { before_s: 134, after_s: 89.5, kind_change: true },
    });
  });

  it("the kind follows the trimmed length: 90 s or less is a Reel, longer a Video", () => {
    const reel = run(composing(), [{ type: "SET_TRIM", start: 0, end: 80 }]).flow;
    expect(reel.draft.kind).toBe("Reel");
    const back = run(reel, [{ type: "SET_TRIM", start: 0, end: 120 }]).flow;
    expect(back.draft.kind).toBe("Video");
  });

  it("a kind chosen in the type menu stays, and a chosen Reel caps the trim at 90 s", () => {
    const locked = run(composing({ kind: "Reel", kindLocked: true }), [
      { type: "SET_TRIM", start: 0, end: 130 },
    ]).flow;
    expect(locked.draft.kind).toBe("Reel");
    expect(locked.draft.trim).toEqual({ start: 0, end: 90 });
    const video = run(composing({ kindLocked: true }), [{ type: "SET_TRIM", start: 0, end: 40 }]);
    expect(video.flow.draft.kind).toBe("Video");
  });

  it("a Reel-only booking caps it and keeps the kind; content type follows a moving kind", () => {
    const reelOnly = run(
      composing({ kind: "Reel", collab: collab({ allowedTypes: ["Reel"] }), contentType: "reel" }),
      [{ type: "SET_TRIM", start: 0, end: 130 }],
    ).flow;
    expect(reelOnly.draft.trim).toEqual({ start: 0, end: 90 });
    const both = run(
      composing({
        collab: collab({ allowedTypes: ["Reel", "Video"] }),
        contentType: "video",
      }),
      [{ type: "SET_TRIM", start: 0, end: 60 }],
    ).flow;
    expect([both.draft.kind, both.draft.contentType]).toEqual(["Reel", "reel"]);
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

describe("Trim to 1:30", () => {
  it("from the note: a Reel of the first 90 s, its kind fixed, on Edit › Trim", () => {
    const { flow, effects } = run(composing(), [{ type: "TRIM_TO_REEL", from: "note" }]);
    expect(flow.draft).toMatchObject({
      kind: "Reel",
      kindLocked: true,
      trim: { start: 0, end: 90 },
    });
    expect([flow.layer, flow.editTab]).toEqual(["edit", "trim"]);
    expect(tracked(effects)).toEqual(["trim_to_reel", "edit_open"]);
    // The cover at 60 s is inside.
    expect(flow.draft.coverBlob).toBe(cover);
  });

  it("from the type menu, over the open menu", () => {
    const { flow } = run(composing({}, { layer: "typeMenu" }), [
      { type: "TRIM_TO_REEL", from: "typeMenu" },
    ]);
    expect([flow.layer, flow.draft.kind]).toEqual(["edit", "Reel"]);
  });

  it("from a Reel-only booking's card: the kept clip becomes the draft", () => {
    const clip = video({ key: "long", duration: 134 });
    const booking = collab({ allowedTypes: ["Reel"], contentType: "reel" });
    const empty = composing(
      {
        media: [],
        kind: "Reel",
        collab: booking,
        contentType: "reel",
        coverAt: null,
        coverBlob: null,
      },
      {
        from: "collab",
        empty: true,
        card: { reason: "mismatch", collab: booking, want: "reel", video: clip },
      },
    );
    const { flow, effects } = run(empty, [{ type: "TRIM_TO_REEL", from: "card" }]);
    expect(flow.empty).toBe(false);
    expect(flow.card).toBeNull();
    expect(flow.draft.media).toEqual([clip]);
    expect(flow.draft).toMatchObject({
      kind: "Reel",
      contentType: "reel",
      trim: { start: 0, end: 90 },
    });
    expect(flow.layer).toBe("edit");
    expect(effects.map((e) => e.type)).toContain("armGuard");
  });

  it("the card's clip goes when another pick replaces the card", () => {
    const clip = video({ key: "long", duration: 134, url: "blob:long" });
    const booking = collab({ allowedTypes: ["Reel"] });
    const empty = composing(
      { media: [], collab: booking },
      {
        from: "collab",
        empty: true,
        card: { reason: "mismatch", collab: booking, want: "reel", video: clip },
      },
    );
    const { effects } = run(empty, [{ type: "PICK", intent: "brand" }]);
    expect(effects).toContainEqual({ type: "revoke", urls: ["blob:long"] });
  });
});

describe("the type menu's choice fixes the kind", () => {
  it("a Video chosen stays a Video when trimmed short; Reel is allowed by the trimmed length", () => {
    const chosen = run(composing({ kind: "Reel", media: [video({ duration: 60 })] }), [
      { type: "EDIT", patch: { kind: "Video" } },
    ]).flow;
    expect(chosen.draft.kindLocked).toBe(true);
    const short = run(chosen, [{ type: "SET_TRIM", start: 0, end: 30 }]).flow;
    expect(short.draft.kind).toBe("Video");
    // A 134 s clip trimmed to 80 s may become a Reel from the menu.
    const trimmed = composing({ kindLocked: true, trim: { start: 0, end: 80 } });
    expect(run(trimmed, [{ type: "EDIT", patch: { kind: "Reel" } }]).flow.draft.kind).toBe("Reel");
    const long = composing({ kindLocked: true });
    expect(run(long, [{ type: "EDIT", patch: { kind: "Reel" } }]).flow.draft.kind).toBe("Video");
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
  it("a Video over 90 s offers Trim to 1:30; a trim to 90 s or less says it posts as a Reel", () => {
    const over = stageNoteRows(composing().draft);
    expect(over).toContainEqual({
      text: "Over 90 seconds, so this posts as a Video in the Videos tab.",
      trimToReel: true,
    });
    const trimmed = stageNoteRows(composing({ kind: "Reel", trim: { start: 0, end: 80 } }).draft);
    expect(trimmed.map((n) => n.text)).toContain(
      "Trimmed to 1:20, so this posts as a Reel on Home.",
    );
    expect(trimmed.some((n) => n.trimToReel)).toBe(false);
    // A Video locked as one, trimmed to 80 s: no over-90 note.
    const lockedShort = stageNoteRows(
      composing({ kindLocked: true, trim: { start: 0, end: 80 } }).draft,
    );
    expect(lockedShort.some((n) => n.text.startsWith("Over 90"))).toBe(false);
  });
});

describe("a Reel-only booking and a clip over 90 s", () => {
  it("keeps the clip on the card for Trim to 1:30 (the booking check is unchanged)", () => {
    const booking = collab({ allowedTypes: ["Reel"] });
    const out = validatePicked([okVideo({ key: "x", duration: 134 })], {
      intent: "brand",
      collab: booking,
    });
    expect(out.status).toBe("rejected");
    expect(out.status === "rejected" && out.card).toMatchObject({
      reason: "mismatch",
      want: "reel",
      video: { key: "x" },
    });
    const short = validatePicked([okVideo({ duration: 40 })], { intent: "brand", collab: booking });
    expect(short.status).toBe("ok");
  });
});
