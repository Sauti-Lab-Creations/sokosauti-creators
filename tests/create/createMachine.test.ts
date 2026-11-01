// The flow machine (spec 2.2): every transition and guard, with the side effects each one asks for,
// and the history entries (2.3) and status bar colour (2.5) each state implies.
import { describe, expect, it } from "vitest";
import {
  CLOSED,
  LAUNCHER,
  backLayers,
  editTabs,
  findProblem,
  newDraft,
  pickerFor,
  step,
  surfaces,
  themeFor,
  type CreateEffect,
  type CreateEvent,
  type MachineEnv,
} from "../../src/components/create/createMachine";
import type {
  ComposingFlow,
  Flow,
  PickingFlow,
  ReadingFlow,
} from "../../src/components/create/types";
import type { PickOutcome } from "../../src/lib/create/validatePicked";
import { ME, SEED, collab, draft, photo, video } from "./fixtures";

const ENV: MachineEnv = { me: ME, holdToUpload: true };
const SIGNED_OUT: MachineEnv = { me: null, holdToUpload: true };

/** Runs events from a state; returns the last state and every effect along the way. */
function run(from: Flow, events: CreateEvent[], env: MachineEnv = ENV) {
  let flow = from;
  const effects: CreateEffect[] = [];
  for (const e of events) {
    const s = step(flow, e, env);
    flow = s.flow;
    effects.push(...s.effects);
  }
  return { flow, effects };
}

const types = (effects: CreateEffect[]) => effects.map((e) => e.type);
const tracked = (effects: CreateEffect[]) =>
  effects.flatMap((e) => (e.type === "track" ? [e.event] : []));

const ok = (o: Partial<Extract<PickOutcome, { status: "ok" }>> = {}): PickOutcome => ({
  status: "ok",
  kind: "Photo",
  media: [photo({ key: "a" })],
  notes: [],
  contentType: null,
  ...o,
});
const rejected: PickOutcome = { status: "rejected", card: { reason: "heic" } };
const FILE = new File([new Uint8Array(4)], "a.jpg", { type: "image/jpeg" });

function composingFrom(over: Partial<ComposingFlow> = {}): ComposingFlow {
  return {
    s: "composing",
    from: "launcher",
    draft: draft(),
    layer: null,
    problem: null,
    empty: false,
    card: null,
    mixed: null,
    ...over,
  };
}

/** The launcher → Upload → files → a usable pick. */
function toComposer(outcome: PickOutcome = ok()) {
  return run(CLOSED, [
    { type: "OPEN", source: "fab" },
    { type: "PICK", intent: "upload" },
    { type: "FILES", files: [FILE] },
    { type: "INSPECTED", outcome, seed: SEED },
  ]);
}

describe("opening", () => {
  it("closed + OPEN(fab) → launcher, with a tick and launcher_opened", () => {
    const { flow, effects } = run(CLOSED, [{ type: "OPEN", source: "fab" }]);
    expect(flow).toEqual(LAUNCHER);
    expect(effects).toEqual([
      { type: "haptic", name: "tick" },
      { type: "track", event: "launcher_opened", props: { source: "fab" } },
    ]);
    expect(backLayers(flow)).toEqual(["launcher"]);
    expect(themeFor(flow)).toBe("#040403");
  });

  it("closed + OPEN(hold) with the flag on → picking(upload) over the launcher, picker clicked", () => {
    const { flow, effects } = run(CLOSED, [{ type: "OPEN", source: "hold" }]);
    expect(flow).toMatchObject({ s: "picking", intent: "upload", from: "launcher" });
    expect(backLayers(flow)).toEqual(["launcher", "composer"]);
    expect(surfaces(flow)).toEqual({ launcher: true, composer: false });
    expect(effects).toContainEqual({
      type: "openPicker",
      intent: "upload",
      picker: { input: "upload", accept: "image/*,video/*", multiple: true },
    });
    expect(effects).toContainEqual({ type: "pending", value: { intent: "upload" } });
    expect(tracked(effects)).toEqual(["launcher_opened", "intent_chosen"]);
  });

  it("OPEN(hold) with the flag off opens the launcher like a tap", () => {
    const { flow } = run(CLOSED, [{ type: "OPEN", source: "hold" }], {
      ...ENV,
      holdToUpload: false,
    });
    expect(flow).toEqual(LAUNCHER);
  });

  it("signed out, every way in shows the launcher (its sign-in card), and tiles do nothing", () => {
    for (const e of [
      { type: "OPEN", source: "hold" },
      { type: "OPEN", source: "collab", collab: collab(), seed: SEED },
    ] as CreateEvent[]) {
      expect(run(CLOSED, [e], SIGNED_OUT).flow).toEqual(LAUNCHER);
    }
    const { flow, effects } = run(LAUNCHER, [{ type: "PICK", intent: "upload" }], SIGNED_OUT);
    expect(flow).toBe(LAUNCHER);
    expect(effects).toEqual([]);
  });

  it("closed + OPEN(collab) → an empty collab composer, and its filtered picker in the same tap", () => {
    const c = collab({ allowedTypes: ["Reel"] });
    const { flow, effects } = run(CLOSED, [
      { type: "OPEN", source: "collab", collab: c, seed: SEED },
    ]);
    const picking = flow as PickingFlow;
    expect(picking).toMatchObject({ s: "picking", intent: "brand", from: "collab", collab: c });
    expect(picking.composer).toMatchObject({ s: "composing", from: "collab", empty: true });
    expect(picking.composer?.draft).toMatchObject({
      kind: "Reel",
      collab: c,
      contentType: "reel",
      paid: { on: true, brand: "Safaricom" },
    });
    expect(backLayers(flow)).toEqual(["composer"]);
    expect(effects).toContainEqual({
      type: "openPicker",
      intent: "brand",
      picker: { input: "videos", accept: "video/*", multiple: false },
    });
    expect(effects).toContainEqual({
      type: "pending",
      value: { intent: "brand", bookingId: c.bookingId },
    });
  });

  it("closed + OPEN(recovery) → the launcher with its banner", () => {
    const { flow } = run(CLOSED, [{ type: "OPEN", source: "recovery", banner: "camera" }]);
    expect(flow).toEqual({ ...LAUNCHER, banner: "camera" });
    expect(run(flow, [{ type: "DISMISS", what: "banner" }]).flow).toEqual(LAUNCHER);
  });

  it("closed + OPEN(again) → that picker over the launcher", () => {
    const { flow, effects } = run(CLOSED, [{ type: "OPEN", source: "again", intent: "record" }]);
    expect(flow).toMatchObject({ s: "picking", intent: "record", from: "launcher" });
    expect(effects).toContainEqual({
      type: "openPicker",
      intent: "record",
      picker: { input: "record", accept: "video/*", multiple: false, capture: "environment" },
    });
  });

  it("closed + OPEN(edit) → the composer with the failed post's draft, guard armed when dirty", () => {
    const d = draft({ caption: "fix me", dirty: true });
    const { flow, effects } = run(CLOSED, [{ type: "OPEN", source: "edit", draft: d }]);
    expect(flow).toMatchObject({ s: "composing", from: "launcher", draft: d, empty: false });
    expect(effects).toEqual([{ type: "armGuard" }]);
  });
});

describe("the launcher", () => {
  it("PICK(i) signed in → picking(i): tick, intent_chosen, pending flag, synchronous click", () => {
    const { flow, effects } = run(LAUNCHER, [{ type: "PICK", intent: "photo" }]);
    expect(flow).toMatchObject({ s: "picking", intent: "photo", from: "launcher" });
    expect(types(effects)).toEqual(["haptic", "track", "pending", "openPicker"]);
  });

  it("a brand card picks with its booking; without one nothing happens", () => {
    const c = collab({ allowedTypes: ["Photo"], contentType: "photo" });
    const { flow, effects } = run(LAUNCHER, [{ type: "PICK", intent: "brand", collab: c }]);
    expect(flow).toMatchObject({ s: "picking", intent: "brand", collab: c });
    expect(effects).toContainEqual({
      type: "openPicker",
      intent: "brand",
      picker: { input: "images", accept: "image/*", multiple: true },
    });
    expect(run(LAUNCHER, [{ type: "PICK", intent: "brand" }]).flow).toBe(LAUNCHER);
  });

  it("append and replace are composer-only", () => {
    expect(run(LAUNCHER, [{ type: "PICK", intent: "append" }]).flow).toBe(LAUNCHER);
    expect(run(LAUNCHER, [{ type: "PICK", intent: "replace" }]).flow).toBe(LAUNCHER);
  });

  it("CLOSE and BACK close it", () => {
    expect(run(LAUNCHER, [{ type: "CLOSE" }]).flow).toEqual(CLOSED);
    expect(run(LAUNCHER, [{ type: "BACK" }]).flow).toEqual(CLOSED);
  });

  it("a tile tap dismisses the error card", () => {
    const withCard = { ...LAUNCHER, card: { reason: "heic" as const } };
    const { flow } = run(withCard, [{ type: "PICK", intent: "upload" }]);
    expect((flow as PickingFlow).launcher?.card).toBeNull();
  });
});

describe("picking", () => {
  const picking = run(LAUNCHER, [{ type: "PICK", intent: "upload" }]).flow;

  it("cancel from the launcher → the launcher; the composer entry is left as a spare", () => {
    expect(backLayers(picking)).toEqual(["launcher", "composer"]);
    const { flow, effects } = run(picking, [{ type: "PICKER_CANCEL" }]);
    expect(flow).toEqual(LAUNCHER);
    // The back stack holds one more entry than the state wants: the spare it reconciles later.
    expect(backLayers(flow)).toEqual(["launcher"]);
    expect(effects).toContainEqual({ type: "pending", value: null });
    expect(tracked(effects)).toEqual(["picker_cancelled"]);
    expect(types(effects)).not.toContain("haptic");
  });

  it("cancel from the composer or Collabs → the composer, unchanged", () => {
    const composer = composingFrom({ draft: draft({ media: [photo(), photo()] }) });
    const p = run(composer, [{ type: "PICK", intent: "append" }]).flow as PickingFlow;
    expect(p.composer).toMatchObject({ s: "composing", draft: composer.draft });
    expect(run(p, [{ type: "PICKER_CANCEL" }]).flow).toBe(p.composer);
    const fromCollab = run(CLOSED, [
      { type: "OPEN", source: "collab", collab: collab(), seed: SEED },
      { type: "PICKER_CANCEL" },
    ]).flow;
    expect(fromCollab).toMatchObject({ s: "composing", from: "collab", empty: true });
  });

  it("two quick camera cancels in a row show the camera hint", () => {
    const one = run(LAUNCHER, [
      { type: "PICK", intent: "record" },
      { type: "PICKER_CANCEL", quick: true },
    ]).flow;
    expect(one).toMatchObject({ s: "launcher", deniedHint: null });
    const two = run(one, [
      { type: "PICK", intent: "record" },
      { type: "PICKER_CANCEL", quick: true },
    ]).flow;
    expect(two).toMatchObject({ s: "launcher", deniedHint: "record" });
    // A slow cancel or another tile starts the count again.
    const slow = run(one, [{ type: "PICK", intent: "record" }, { type: "PICKER_CANCEL" }]).flow;
    expect(slow).toMatchObject({ deniedHint: null, quickCancel: null });
  });

  it("FILES (at least one) → reading, and the pending flag is cleared", () => {
    const { flow, effects } = run(picking, [{ type: "FILES", files: [FILE] }]);
    expect(flow).toMatchObject({ s: "reading", intent: "upload", from: "launcher", files: [FILE] });
    expect(surfaces(flow)).toEqual({ launcher: true, composer: true });
    expect(effects).toEqual([{ type: "pending", value: null }]);
  });

  it("FILES with nothing counts as a cancel", () => {
    expect(run(picking, [{ type: "FILES", files: [] }]).flow).toEqual(LAUNCHER);
  });
});

describe("reading", () => {
  it("INSPECTED(ok) → composing with the draft built from the seed", () => {
    const { flow, effects } = toComposer();
    const c = flow as ComposingFlow;
    expect(c).toMatchObject({ s: "composing", from: "launcher", layer: null, empty: false });
    expect(c.draft).toMatchObject({
      id: SEED.id,
      intent: "upload",
      kind: "Photo",
      topic: "Comedy",
      dirty: false,
      collab: null,
    });
    expect(tracked(effects)).toContain("media_picked");
    expect(backLayers(flow)).toEqual(["launcher", "composer"]);
    expect(themeFor(flow)).toBe("#0B0907");
  });

  it("a camera capture starts dirty and arms the guard", () => {
    const { flow, effects } = run(CLOSED, [
      { type: "OPEN", source: "fab" },
      { type: "PICK", intent: "record" },
      { type: "FILES", files: [FILE] },
      { type: "INSPECTED", outcome: ok({ kind: "Reel", media: [video()] }), seed: SEED },
    ]);
    expect((flow as ComposingFlow).draft).toMatchObject({ fromCamera: true, dirty: true });
    expect(effects).toContainEqual({ type: "armGuard" });
    expect(backLayers(flow)).toEqual(["launcher", "composer", "guard"]);
  });

  it("INSPECTED(mixed) → composing with the mixed dialog", () => {
    const { flow } = toComposer({
      status: "mixed",
      photos: [photo()],
      videos: [video()],
      notes: [],
    });
    expect(flow).toMatchObject({ s: "composing", layer: "mixed", empty: true });
    expect(backLayers(flow)).toEqual(["launcher", "composer"]);
  });

  it("INSPECTED(rejected) from the launcher → the launcher with the card, error haptic", () => {
    const { flow, effects } = toComposer(rejected);
    expect(flow).toEqual({ ...LAUNCHER, card: { reason: "heic" } });
    expect(effects).toContainEqual({ type: "haptic", name: "error" });
    expect(effects).toContainEqual({ type: "track", event: "rejected", props: { reason: "heic" } });
  });

  it("INSPECTED(rejected) from Collabs → the empty composer with the card in the stage", () => {
    const { flow, effects } = run(CLOSED, [
      { type: "OPEN", source: "collab", collab: collab(), seed: SEED },
      { type: "FILES", files: [FILE] },
      { type: "INSPECTED", outcome: rejected, seed: SEED },
    ]);
    expect(flow).toMatchObject({
      s: "composing",
      from: "collab",
      empty: true,
      card: { reason: "heic" },
    });
    expect(effects).toContainEqual({ type: "haptic", name: "error" });
  });

  it("INSPECTED(rejected) on append or replace → the composer unchanged, with a snackbar", () => {
    const composer = composingFrom({ draft: draft({ media: [photo(), photo()] }) });
    const { flow, effects } = run(composer, [
      { type: "PICK", intent: "append" },
      { type: "FILES", files: [FILE] },
      { type: "INSPECTED", outcome: rejected, seed: SEED },
    ]);
    expect(flow).toEqual({ ...composer, layer: null, card: null });
    expect(effects).toContainEqual({ type: "snack", note: { reason: "heic" } });
    expect(effects).toContainEqual({ type: "haptic", name: "error" });
  });

  it("a kind switched for the brief also shows as a snackbar (S5-f)", () => {
    const c = collab({ allowedTypes: ["Video"], contentType: "video" });
    const note = { key: "note.switched" as const, kind: "Video" as const, collab: c };
    const { flow, effects } = run(CLOSED, [
      { type: "OPEN", source: "collab", collab: c, seed: SEED },
      { type: "FILES", files: [FILE] },
      {
        type: "INSPECTED",
        outcome: ok({ kind: "Video", media: [video()], notes: [note], contentType: "video" }),
        seed: SEED,
      },
    ]);
    expect(flow).toMatchObject({ s: "composing", empty: false });
    expect(effects).toContainEqual({ type: "snack", note });
  });
});

describe("the mixed dialog", () => {
  const p = photo({ key: "p1" });
  const v = video({ key: "v1" });
  const mixed = toComposer({ status: "mixed", photos: [p], videos: [v], notes: [] }).flow;

  it("CHOOSE_MIXED(video) keeps only the video and revokes the photo's preview", () => {
    const { flow, effects } = run(mixed, [{ type: "CHOOSE_MIXED", choice: "video" }]);
    expect(flow).toMatchObject({ s: "composing", layer: null, empty: false, mixed: null });
    expect((flow as ComposingFlow).draft.media).toEqual([v]);
    expect((flow as ComposingFlow).draft.kind).toBe("Reel");
    expect(effects).toContainEqual({ type: "revoke", urls: [p.previewUrl] });
  });

  it("CHOOSE_MIXED(photos) keeps the photos", () => {
    const { flow } = run(mixed, [{ type: "CHOOSE_MIXED", choice: "photos" }]);
    expect((flow as ComposingFlow).draft.media).toEqual([p]);
  });

  it("BACK or cancel → the launcher, the composer exits", () => {
    expect(run(mixed, [{ type: "BACK" }]).flow).toEqual(LAUNCHER);
    expect(run(mixed, [{ type: "CHOOSE_MIXED", choice: null }]).flow).toEqual(LAUNCHER);
  });

  it("is modal: other events do nothing", () => {
    expect(run(mixed, [{ type: "SUBMIT", needsAck: false }]).flow).toBe(mixed);
    expect(run(mixed, [{ type: "OPEN_LAYER", layer: "typeMenu" }]).flow).toBe(mixed);
  });
});

describe("editing", () => {
  const composer = toComposer().flow as ComposingFlow;

  it("EDIT dirties the draft and arms the guard the first time", () => {
    const first = run(composer, [{ type: "EDIT", patch: { caption: "hi" } }]);
    expect((first.flow as ComposingFlow).draft).toMatchObject({ caption: "hi", dirty: true });
    expect(first.effects).toEqual([{ type: "armGuard" }]);
    expect(backLayers(first.flow)).toEqual(["launcher", "composer", "guard"]);
    const second = run(first.flow, [{ type: "EDIT", patch: { caption: "hi there" } }]);
    expect(second.effects).toEqual([]);
  });

  it("a view change (default cover, booking check) does not dirty", () => {
    const { flow, effects } = run(composer, [
      { type: "EDIT", patch: { coverAt: 4.2 }, view: true },
    ]);
    expect((flow as ComposingFlow).draft).toMatchObject({ coverAt: 4.2, dirty: false });
    expect(effects).toEqual([]);
  });

  it("a type change the menu allows is tracked; one it doesn't is ignored", () => {
    const reel = composingFrom({
      draft: draft({ kind: "Reel", media: [video({ duration: 30 })] }),
    });
    const toVideo = run(reel, [{ type: "EDIT", patch: { kind: "Video" } }]);
    expect((toVideo.flow as ComposingFlow).draft.kind).toBe("Video");
    expect(toVideo.effects).toContainEqual({
      type: "track",
      event: "type_overridden",
      props: { from: "Reel", to: "Video" },
    });
    // No length cap (owner, 1 Nov 2026): a 2:14 reel switches back to a Home video.
    const long = composingFrom({
      draft: draft({ kind: "Video", media: [video({ duration: 134 })] }),
    });
    const toReel = run(long, [{ type: "EDIT", patch: { kind: "Reel" } }]);
    expect((toReel.flow as ComposingFlow).draft.kind).toBe("Reel");
    // A kind the booking doesn't take is still ignored.
    const booked = composingFrom({
      draft: draft({
        kind: "Video",
        media: [video({ duration: 30 })],
        collab: collab({ contentType: "video", allowedTypes: ["Video"] }),
      }),
    });
    const refused = run(booked, [{ type: "EDIT", patch: { kind: "Reel" } }]);
    expect((refused.flow as ComposingFlow).draft.kind).toBe("Video");
  });

  describe("one shape per carousel (create-v3 1.4 item 3)", () => {
    const wide = photo({ key: "w", width: 3000, height: 2000 });
    const tall = photo({ key: "t", width: 1080, height: 1920 });
    const square = photo({ key: "s", width: 2000, height: 2000 });
    const crops = {
      w: { x: 300, y: 200, w: 1200, h: 800 },
      t: { x: 100, y: 500, w: 540, h: 360 },
    };
    const at = (aspect: "4:5" | "1:1" | "original", media = [wide, tall, square]) =>
      composingFrom({ draft: draft({ media, aspect, crops, dirty: true }) });
    const after = (f: Flow) => (f as ComposingFlow).draft;

    it("refits every saved crop around its centre when the aspect changes, instead of resetting", () => {
      const { flow, effects } = run(at("original"), [{ type: "EDIT", patch: { aspect: "4:5" } }]);
      const d = after(flow);
      expect(Object.keys(d.crops).sort()).toEqual(["t", "w"]);
      for (const k of ["w", "t"] as const) {
        const c = d.crops[k];
        expect(c.w / c.h).toBeCloseTo(0.8, 1);
        expect(c.x + c.w / 2).toBeCloseTo(crops[k].x + crops[k].w / 2, -1);
        expect(c.y + c.h / 2).toBeCloseTo(crops[k].y + crops[k].h / 2, -1);
      }
      // Choosing an aspect is the creator's own: no snackbar.
      expect(types(effects)).not.toContain("shapeSnack");
    });

    it("a reorder at Original that makes another photo first moves R, refits and says so", () => {
      const { flow, effects } = run(at("original"), [
        { type: "EDIT", patch: { media: [tall, wide, square] } },
      ]);
      // R is the 9:16 photo's own shape now (the photo range reaches 9:16).
      expect(after(flow).crops.w.w / after(flow).crops.w.h).toBeCloseTo(9 / 16, 1);
      expect(effects).toContainEqual({ type: "shapeSnack" });
    });

    it("removing photo 1 at Original refits the rest, and keeps the removed photo's crop for Undo", () => {
      const { flow, effects } = run(at("original"), [
        { type: "EDIT", patch: { media: [tall, square] } },
      ]);
      expect(after(flow).crops.t.w / after(flow).crops.t.h).toBeCloseTo(9 / 16, 1);
      expect(after(flow).crops.w).toEqual(crops.w);
      expect(effects).toContainEqual({ type: "shapeSnack" });
    });

    it("Undo after removing photo 1 keeps its own framing, and refits only the others back", () => {
      // Photo 1 zoomed 2.5× at Original (R 1.5); removing it makes R 0.8, Undo makes it 1.5 again.
      const removed = run(at("original"), [{ type: "EDIT", patch: { media: [tall, square] } }]);
      const undone = run(removed.flow, [{ type: "EDIT", patch: { media: [wide, tall, square] } }]);
      const d = after(undone.flow);
      expect(d.crops.w).toEqual(crops.w);
      expect(d.crops.t.w / d.crops.t.h).toBeCloseTo(1.5, 2);
      expect(d.crops.t.y + d.crops.t.h / 2).toBeCloseTo(crops.t.y + crops.t.h / 2, -1);
    });

    it("leaves crops alone when R stays, or when the edit sets them itself", () => {
      const same = run(at("4:5"), [{ type: "EDIT", patch: { media: [tall, wide, square] } }]);
      expect(after(same.flow).crops).toEqual(crops);
      expect(types(same.effects)).not.toContain("shapeSnack");
      const reset = run(at("original"), [{ type: "EDIT", patch: { aspect: "1:1", crops: {} } }]);
      expect(after(reset.flow).crops).toEqual({});
    });

    it("choosing Original drops every crop, so Original means whole (owner, 30 Oct 2026)", () => {
      // A crop made at 4:5 or 1:1 is never refit to cut a photo under Original's line.
      for (const from of ["4:5", "1:1"] as const) {
        const { flow, effects } = run(at(from), [{ type: "EDIT", patch: { aspect: "original" } }]);
        expect(after(flow).aspect).toBe("original");
        expect(after(flow).crops).toEqual({});
        expect(types(effects)).not.toContain("shapeSnack");
      }
      // The reviewer's path: 3:2 and 16:9 at Original, 4:5, a dragged window on photo 2, Original.
      const p1 = photo({ key: "p1", width: 3000, height: 2000 });
      const p2 = photo({ key: "p2", width: 3200, height: 1800 });
      const start = composingFrom({ draft: draft({ media: [p1, p2], aspect: "original" }) });
      const { flow } = run(start, [
        { type: "EDIT", patch: { aspect: "4:5" } },
        { type: "EDIT", patch: { crops: { p2: { x: 450, y: 0, w: 1440, h: 1800 } } } },
        { type: "EDIT", patch: { aspect: "original" } },
      ]);
      expect(after(flow).crops).toEqual({});
      // A crop made at Original stays: it is the creator's own, and the stage note names Reset.
      const own = run(flow, [
        { type: "EDIT", patch: { crops: { p2: { x: 100, y: 0, w: 2700, h: 1800 } } } },
      ]);
      expect(after(own.flow).crops.p2).toEqual({ x: 100, y: 0, w: 2700, h: 1800 });
    });

    it("a single photo never shows the snackbar", () => {
      const { effects } = run(at("original", [wide]), [{ type: "EDIT", patch: { media: [tall] } }]);
      expect(types(effects)).not.toContain("shapeSnack");
    });
  });

  it("a collab's content_type follows a type change", () => {
    const c = collab({ allowedTypes: ["Reel", "Video"] });
    const d = composingFrom({
      draft: draft({ kind: "Reel", media: [video()], collab: c, contentType: "reel" }),
    });
    const { flow } = run(d, [{ type: "EDIT", patch: { kind: "Video" } }]);
    expect((flow as ComposingFlow).draft.contentType).toBe("video");
  });

  it("OPEN_LAYER pushes a layer entry for menus, Edit, Cover and Preview only", () => {
    for (const layer of ["typeMenu", "aspectMenu", "edit", "preview"] as const) {
      const { flow } = run(composer, [{ type: "OPEN_LAYER", layer }]);
      expect(flow).toMatchObject({ layer });
      expect(backLayers(flow).at(-1)).toBe(layer);
    }
    const adjust = run(composer, [{ type: "OPEN_LAYER", layer: "edit" }]).flow;
    expect(themeFor(adjust)).toBe("#000000");
    expect(themeFor(adjust, { appBar: true })).toBe("#000000");
    for (const layer of ["discard", "mixed", "ack"] as const) {
      expect(run(composer, [{ type: "OPEN_LAYER", layer }]).flow).toBe(composer);
    }
  });

  it("Edit and the aspect menu are for photos; Cover for a video this phone can show", () => {
    const vid = composingFrom({ draft: draft({ kind: "Reel", media: [video()] }) });
    expect(run(vid, [{ type: "OPEN_LAYER", layer: "edit" }]).flow).toBe(vid);
    expect(run(vid, [{ type: "OPEN_LAYER", layer: "cover" }]).flow).toMatchObject({
      layer: "cover",
    });
    expect(run(composer, [{ type: "OPEN_LAYER", layer: "cover" }]).flow).toBe(composer);
    const hevc = composingFrom({
      draft: draft({ kind: "Video", media: [video({ previewable: false })] }),
    });
    expect(run(hevc, [{ type: "OPEN_LAYER", layer: "cover" }]).flow).toBe(hevc);
  });

  it("an empty stage opens no layer", () => {
    const empty = composingFrom({ empty: true, draft: draft({ media: [] }) });
    expect(run(empty, [{ type: "OPEN_LAYER", layer: "typeMenu" }]).flow).toBe(empty);
  });

  it("from the composer: append while under 10 photos, replace when media is in", () => {
    const one = run(composer, [{ type: "PICK", intent: "append" }]);
    expect(one.flow).toMatchObject({ s: "picking", intent: "append", from: "composer" });
    expect(one.effects).toContainEqual({
      type: "openPicker",
      intent: "append",
      picker: { input: "images", accept: "image/*", multiple: true },
    });
    const ten = composingFrom({
      draft: draft({ media: Array.from({ length: 10 }, () => photo()) }),
    });
    expect(run(ten, [{ type: "PICK", intent: "append" }]).flow).toBe(ten);
    const vid = composingFrom({ draft: draft({ kind: "Reel", media: [video()] }) });
    expect(run(vid, [{ type: "PICK", intent: "replace" }]).effects).toContainEqual({
      type: "openPicker",
      intent: "replace",
      picker: { input: "videos", accept: "video/*", multiple: false },
    });
  });

  it("appended photos join the carousel and dirty the draft", () => {
    const extra = photo({ key: "x" });
    const { flow, effects } = run(composer, [
      { type: "PICK", intent: "append" },
      { type: "FILES", files: [FILE] },
      { type: "INSPECTED", outcome: ok({ media: [extra] }), seed: SEED },
    ]);
    const d = (flow as ComposingFlow).draft;
    expect(d.media.map((m) => m.key)).toEqual(["a", "x"]);
    expect(d.dirty).toBe(true);
    expect(effects).toContainEqual({ type: "armGuard" });
  });

  it("replaced media starts its crops and cover over and revokes the old URLs", () => {
    const old = video({ key: "old" });
    const vid = composingFrom({
      draft: draft({ kind: "Reel", media: [old], coverAt: 3, crops: {} }),
    });
    const next = video({ key: "new", duration: 120 });
    const { flow, effects } = run(vid, [
      { type: "PICK", intent: "replace" },
      { type: "FILES", files: [FILE] },
      { type: "INSPECTED", outcome: ok({ kind: "Video", media: [next] }), seed: SEED },
    ]);
    expect((flow as ComposingFlow).draft).toMatchObject({
      kind: "Video",
      media: [next],
      coverAt: null,
      dirty: true,
    });
    expect(effects).toContainEqual({ type: "revoke", urls: [old.url] });
  });

  it("typed while added photos are read: kept by Back, by a rejected pick and by the photos", () => {
    const reading = run(composer, [
      { type: "PICK", intent: "append" },
      { type: "FILES", files: [FILE] },
      { type: "EDIT", patch: { caption: "Z more" } },
    ]);
    expect(reading.flow).toMatchObject({
      s: "reading",
      composer: { draft: { caption: "Z more" } },
    });
    expect(reading.effects).toContainEqual({ type: "armGuard" });
    // Back: the composer as it is now, with what was typed.
    const back = run(reading.flow, [{ type: "BACK" }]).flow as ComposingFlow;
    expect(back).toMatchObject({ s: "composing", draft: { caption: "Z more", dirty: true } });
    // A later edit is the one that stays: nothing typed earlier comes back over it.
    const later = run(back, [
      { type: "EDIT", patch: { caption: "Z final" } },
      { type: "PICK", intent: "append" },
      { type: "FILES", files: [FILE] },
      { type: "INSPECTED", outcome: ok({ media: [photo({ key: "x" })] }), seed: SEED },
    ]).flow as ComposingFlow;
    expect(later.draft).toMatchObject({ caption: "Z final" });
    expect(later.draft.media.map((m) => m.key)).toEqual(["a", "x"]);
    // A rejected pick keeps it too.
    const refused = run(reading.flow, [{ type: "INSPECTED", outcome: rejected, seed: SEED }]);
    expect((refused.flow as ComposingFlow).draft.caption).toBe("Z more");
  });

  it("with no composer yet, an edit while reading waits for the draft (the composer keeps it)", () => {
    const reading = run(CLOSED, [
      { type: "OPEN", source: "fab" },
      { type: "PICK", intent: "upload" },
      { type: "FILES", files: [FILE] },
    ]).flow;
    expect(run(reading, [{ type: "EDIT", patch: { caption: "x" } }]).flow).toBe(reading);
  });
});

describe("the Edit layer (create-v3 5.3 to 5.6)", () => {
  const photos = () => [
    photo({ key: "a", width: 3000, height: 2000 }),
    photo({ key: "b", width: 3000, height: 4000 }),
  ];
  const carousel = () =>
    composingFrom({ draft: draft({ media: photos(), aspect: "original", dirty: false }) });

  it("opens on a tab with one history entry; tabs push none and Back keeps the changes", () => {
    const start = carousel();
    const opened = run(start, [{ type: "EDIT_OPEN", tab: "looks" }]);
    expect(opened.flow).toMatchObject({ layer: "edit", editTab: "looks" });
    expect(backLayers(opened.flow)).toEqual(["launcher", "composer", "edit"]);
    expect(themeFor(opened.flow)).toBe("#000000");
    expect(opened.effects).toEqual([
      { type: "track", event: "edit_open", props: { tab: "looks", kind: "Photo" } },
    ]);
    const tabbed = run(opened.flow, [
      { type: "EDIT_TAB", tab: "light" },
      { type: "EDIT_TAB", tab: "crop" },
    ]);
    expect(tabbed.flow).toMatchObject({ layer: "edit", editTab: "crop" });
    expect(backLayers(tabbed.flow)).toEqual(["launcher", "composer", "edit"]);
    const looked = run(tabbed.flow, [{ type: "SET_LOOK", look: "jua" }, { type: "BACK" }]);
    expect(looked.flow).toMatchObject({ layer: null });
    expect((looked.flow as ComposingFlow).draft.edit?.look).toBe("jua");
  });

  it("is for photos: a video, a GIF-only post or an empty stage doesn't open it", () => {
    const vid = composingFrom({ draft: draft({ kind: "Reel", media: [video()] }) });
    expect(run(vid, [{ type: "EDIT_OPEN", tab: "looks" }]).flow).toBe(vid);
    const gif = composingFrom({ draft: draft({ media: [photo({ gif: true })] }) });
    expect(editTabs(gif.draft)).toEqual(["crop"]);
    // Looks and Light need a photo that isn't a GIF: the layer opens on Crop instead.
    expect(run(gif, [{ type: "EDIT_OPEN", tab: "looks" }]).flow).toMatchObject({
      editTab: "crop",
    });
    const empty = composingFrom({ empty: true, draft: draft({ media: [] }) });
    expect(run(empty, [{ type: "EDIT_OPEN", tab: "crop" }]).flow).toBe(empty);
  });

  it("every edit sets dirty and arms the guard once", () => {
    const start = carousel();
    const events: CreateEvent[] = [
      { type: "SET_LOOK", look: "usiku" },
      { type: "SET_STRENGTH", n: 70 },
      { type: "SET_LIGHT", tool: "contrast", value: 12 },
      { type: "RESET_LIGHT" },
    ];
    for (const e of events) {
      const s = run(
        start,
        e.type === "RESET_LIGHT" ? [{ type: "SET_LIGHT", tool: "fade", value: 5 }, e] : [e],
      );
      expect((s.flow as ComposingFlow).draft.dirty).toBe(true);
      expect(types(s.effects).filter((t) => t === "armGuard")).toHaveLength(1);
    }
  });

  it("a new look starts at full strength; strength and light are held in range", () => {
    const { flow, effects } = run(carousel(), [
      { type: "SET_LOOK", look: "usiku" },
      { type: "SET_STRENGTH", n: 140 },
      { type: "SET_STRENGTH", n: 70.4 },
      { type: "SET_LIGHT", tool: "warmth", value: -30 },
      { type: "SET_LIGHT", tool: "contrast", value: 12 },
      { type: "SET_LOOK", look: "jua" },
    ]);
    const d = (flow as ComposingFlow).draft;
    expect(d.edit).toEqual({
      look: "jua",
      strength: 100,
      light: { brightness: 0, contrast: 12, saturation: 0, warmth: 0, fade: 0, vignette: 0 },
    });
    // 140 is held at 100 and Warmth at 0, which they already were: nothing to record.
    expect(tracked(effects)).toEqual(["look_set", "look_set", "light_set", "look_set"]);
    // The same value again changes nothing.
    expect(run(flow, [{ type: "SET_LOOK", look: "jua" }]).flow).toBe(flow);
    const reset = run(flow, [{ type: "RESET_LIGHT" }]).flow as ComposingFlow;
    expect(reset.draft.edit?.light.contrast).toBe(0);
    expect(run(reset, [{ type: "RESET_LIGHT" }]).flow).toBe(reset);
  });

  it("a new draft starts at Original, and new media starts the look over", () => {
    const { flow } = toComposer();
    expect((flow as ComposingFlow).draft.edit).toEqual({
      look: "original",
      strength: 100,
      light: { brightness: 0, contrast: 0, saturation: 0, warmth: 0, fade: 0, vignette: 0 },
    });
    const looked = run(flow, [{ type: "SET_LOOK", look: "soko" }]).flow;
    const replaced = run(looked, [
      { type: "PICK", intent: "replace" },
      { type: "FILES", files: [FILE] },
      { type: "INSPECTED", outcome: ok({ media: [photo({ key: "z" })] }), seed: SEED },
    ]).flow as ComposingFlow;
    expect(replaced.draft.edit?.look).toBe("original");
  });

  it("ROTATE turns the photo, frees its old preview and centres its crop again", () => {
    const start = composingFrom({
      draft: draft({
        media: photos(),
        aspect: "4:5",
        crops: { a: { x: 10, y: 0, w: 1600, h: 2000 }, b: { x: 0, y: 100, w: 3000, h: 3750 } },
      }),
    });
    const { flow, effects } = run(start, [
      {
        type: "ROTATE",
        key: "b",
        rotation: 90,
        width: 4000,
        height: 3000,
        previewUrl: "blob:turned-b",
      },
    ]);
    const d = (flow as ComposingFlow).draft;
    expect(d.media[1]).toMatchObject({
      key: "b",
      rotation: 90,
      width: 4000,
      height: 3000,
      previewUrl: "blob:turned-b",
    });
    expect(d.crops).toEqual({ a: { x: 10, y: 0, w: 1600, h: 2000 } });
    expect(d.dirty).toBe(true);
    expect(effects).toContainEqual({ type: "revoke", urls: ["blob:preview-b"] });
    expect(tracked(effects)).toContain("rotate");
    // 4:5 doesn't follow photo 1, so nothing else is refit and nothing is said.
    expect(types(effects)).not.toContain("shapeSnack");
  });

  it("turning photo 1 at Original changes R: the others are refit and the snackbar says so", () => {
    const start = composingFrom({
      draft: draft({
        media: photos(),
        aspect: "original",
        crops: { b: { x: 0, y: 1000, w: 3000, h: 2000 } },
      }),
    });
    // Photo 1 was 3:2 (R 1.5); turned it is 2:3, so R becomes 2:3 (inside the photo range).
    const { flow, effects } = run(start, [
      {
        type: "ROTATE",
        key: "a",
        rotation: 90,
        width: 2000,
        height: 3000,
        previewUrl: "blob:turned-a",
      },
    ]);
    const d = (flow as ComposingFlow).draft;
    expect(d.crops.b.w / d.crops.b.h).toBeCloseTo(2 / 3, 2);
    expect(types(effects)).toContain("shapeSnack");
  });

  it("a ROTATE for a photo that has gone only frees the preview it made", () => {
    const start = carousel();
    const { flow, effects } = run(start, [
      { type: "ROTATE", key: "gone", rotation: 90, width: 1, height: 1, previewUrl: "blob:x" },
    ]);
    expect(flow).toBe(start);
    expect(effects).toEqual([{ type: "revoke", urls: ["blob:x"] }]);
  });
});

describe("back", () => {
  const composer = toComposer().flow as ComposingFlow;
  const dirty = run(composer, [{ type: "EDIT", patch: { caption: "x" } }]).flow;

  it("with a layer open closes that layer only", () => {
    const menu = run(dirty, [{ type: "OPEN_LAYER", layer: "typeMenu" }]).flow;
    expect(run(menu, [{ type: "BACK" }]).flow).toEqual({ ...menu, layer: null });
  });

  it("clean, no layer → the launcher (from Collabs: closed), media URLs revoked", () => {
    const { flow, effects } = run(composer, [{ type: "BACK" }]);
    expect(flow).toEqual(LAUNCHER);
    expect(effects).toContainEqual({ type: "revoke", urls: ["blob:preview-a"] });
    const fromCollab = composingFrom({ from: "collab" });
    expect(run(fromCollab, [{ type: "BACK" }]).flow).toEqual(CLOSED);
  });

  it("dirty, no layer → the discard sheet; the guard entry is gone while it is up", () => {
    const { flow } = run(dirty, [{ type: "BACK" }]);
    expect(flow).toMatchObject({ s: "composing", layer: "discard" });
    expect(backLayers(flow)).toEqual(["launcher", "composer"]);
  });

  it("on the discard sheet, BACK or Keep editing returns to the composer and re-arms the guard", () => {
    const sheet = run(dirty, [{ type: "BACK" }]).flow;
    for (const e of [{ type: "BACK" }, { type: "KEEP_EDITING" }] as CreateEvent[]) {
      const { flow } = run(sheet, [e]);
      expect(flow).toMatchObject({ layer: null });
      expect(backLayers(flow)).toEqual(["launcher", "composer", "guard"]);
    }
  });

  it("three backs from a dirty composer never leave home: discard, keep, discard", () => {
    const { flow } = run(dirty, [{ type: "BACK" }, { type: "BACK" }, { type: "BACK" }]);
    expect(flow).toMatchObject({ s: "composing", layer: "discard" });
  });

  it("DISCARD → the launcher (from Collabs: closed), URLs revoked, saved draft cleared", () => {
    const sheet = run(dirty, [{ type: "BACK" }]).flow;
    const { flow, effects } = run(sheet, [{ type: "DISCARD" }]);
    expect(flow).toEqual(LAUNCHER);
    expect(types(effects)).toEqual(["revoke", "clearSavedDraft", "track"]);
    expect(tracked(effects)).toEqual(["discarded"]);
    const collabSheet = { ...(sheet as ComposingFlow), from: "collab" as const };
    expect(run(collabSheet, [{ type: "DISCARD" }]).flow).toEqual(CLOSED);
  });

  it("back while reading returns to where the pick started", () => {
    const reading = run(LAUNCHER, [
      { type: "PICK", intent: "upload" },
      { type: "FILES", files: [FILE] },
    ]).flow as ReadingFlow;
    expect(run(reading, [{ type: "BACK" }]).flow).toEqual(LAUNCHER);
  });
});

describe("posting", () => {
  const composer = toComposer().flow as ComposingFlow;

  it("a problem keeps the composer, with the problem and an error haptic", () => {
    const linked = run(composer, [
      { type: "EDIT", patch: { caption: "buy at kiosk.co.ke" } },
      { type: "SUBMIT", needsAck: false },
    ]);
    expect(linked.flow).toMatchObject({
      s: "composing",
      problem: { code: "captionLink", match: "kiosk.co.ke" },
    });
    expect(linked.effects).toContainEqual({ type: "haptic", name: "error" });
    expect(types(linked.effects)).not.toContain("enqueue");
  });

  it("waiting for media is a problem without the error haptic", () => {
    const { flow, effects } = run(composer, [{ type: "SUBMIT", needsAck: false, preparing: true }]);
    expect(flow).toMatchObject({ problem: { code: "preparing" } });
    expect(effects).toEqual([]);
  });

  it("the first post ever asks for the acknowledgement first", () => {
    const { flow, effects } = run(composer, [{ type: "SUBMIT", needsAck: true }]);
    expect(flow).toMatchObject({ s: "composing", layer: "ack" });
    expect(effects).toEqual([]);
    expect(run(flow, [{ type: "BACK" }]).flow).toMatchObject({ s: "composing", layer: null });
    const posted = run(flow, [{ type: "ACK_OK" }]);
    expect(posted.flow).toMatchObject({ s: "handoff" });
  });

  it("ok → handoff: confirm haptic, post_tapped, enqueue, flight; HANDOFF_DONE closes", () => {
    const { flow, effects } = run(composer, [{ type: "SUBMIT", needsAck: false }]);
    expect(flow).toMatchObject({ s: "handoff", from: "launcher" });
    expect(backLayers(flow)).toEqual([]);
    expect(effects).toEqual([
      { type: "haptic", name: "confirm" },
      { type: "track", event: "post_tapped", props: { kind: "Photo", collab: false } },
      {
        type: "enqueue",
        draft: composer.draft,
        firstPost: false,
        creatorName: "Amina Wanjiru",
        ownerId: ME.id,
      },
      { type: "handoff", draft: composer.draft, from: "launcher" },
    ]);
    expect(run(flow, [{ type: "HANDOFF_DONE" }]).flow).toEqual(CLOSED);
  });

  it("the post is handed over as the signed-in creator's; signed out, Post does nothing", () => {
    const signedOut = run(composer, [{ type: "SUBMIT", needsAck: false }], SIGNED_OUT);
    expect(signedOut.flow).toBe(composer);
    expect(types(signedOut.effects)).not.toContain("enqueue");
    const acked = run({ ...composer, layer: "ack" }, [{ type: "ACK_OK" }], SIGNED_OUT);
    expect(types(acked.effects)).not.toContain("enqueue");
  });

  it("a creator with no posts is marked for the first-post sheet", () => {
    const { effects } = run(composer, [{ type: "SUBMIT", needsAck: false }], {
      ...ENV,
      me: { ...ME, postCount: 0 },
    });
    expect(effects).toContainEqual(expect.objectContaining({ type: "enqueue", firstPost: true }));
  });

  it("CLOSE during the handoff leaves the URLs to the upload job", () => {
    const handoff = run(composer, [{ type: "SUBMIT", needsAck: false }]).flow;
    expect(run(handoff, [{ type: "CLOSE" }])).toEqual({ flow: CLOSED, effects: [] });
  });

  it("an empty stage or an open layer can't post", () => {
    const empty = composingFrom({ empty: true, draft: draft({ media: [] }) });
    expect(run(empty, [{ type: "SUBMIT", needsAck: false }]).flow).toBe(empty);
    const menu = run(composer, [{ type: "OPEN_LAYER", layer: "typeMenu" }]).flow;
    expect(run(menu, [{ type: "SUBMIT", needsAck: false }]).flow).toBe(menu);
  });
});

describe("findProblem, in the order S5-d lists them", () => {
  it("caption link, then paid brand missing, then a link in location or brand, then unfunded", () => {
    expect(findProblem(draft({ caption: "www.x.com", paid: { on: true, brand: "" } }))).toEqual({
      code: "captionLink",
      match: "www.x.com",
    });
    expect(findProblem(draft({ paid: { on: true, brand: "  " } }))).toEqual({ code: "paidBrand" });
    expect(findProblem(draft({ location: "shop.co.ke" }))).toEqual({
      code: "fieldLink",
      field: "location",
    });
    expect(findProblem(draft({ paid: { on: true, brand: "kiosk.co.ke" } }))).toEqual({
      code: "fieldLink",
      field: "brand",
    });
    const unfunded = draft({ collab: collab(), preflight: { blocked: "unfunded" } });
    expect(findProblem(unfunded)).toEqual({ code: "unfunded" });
    expect(findProblem(draft(), true)).toEqual({ code: "preparing" });
    expect(findProblem(draft())).toBeNull();
  });

  it("a booked post's locked paid row is never a problem", () => {
    expect(findProblem(draft({ collab: collab(), paid: { on: true, brand: "" } }))).toBeNull();
  });
});

describe("pickerFor (S2)", () => {
  it("matches the hidden inputs table", () => {
    expect(pickerFor("upload")).toEqual({
      input: "upload",
      accept: "image/*,video/*",
      multiple: true,
    });
    expect(pickerFor("photo")).toEqual({
      input: "photo",
      accept: "image/*",
      multiple: false,
      capture: "environment",
    });
    expect(pickerFor("replace", { media: "photos" })).toEqual({
      input: "images",
      accept: "image/*",
      multiple: true,
    });
  });
});

describe("the status bar (2.5)", () => {
  it("darkens under the composer's scrims and follows its scrolled app bar", () => {
    const composer = composingFrom({ draft: draft({ media: [photo()] }) });
    expect(themeFor(composer)).toBe("#0B0907");
    expect(themeFor(composer, { appBar: true })).toBe("#14110E");
    for (const layer of ["discard", "mixed", "ack"] as const) {
      expect(themeFor({ ...composer, layer })).toBe("#040403");
      expect(themeFor({ ...composer, layer }, { appBar: true })).toBe("#040403");
    }
    expect(themeFor({ ...composer, layer: "typeMenu" }, { appBar: true })).toBe("#14110E");
  });
});

describe("a new draft's photo shape (owner, 30 Oct 2026)", () => {
  it("starts at Original, so nothing is cut unless the creator chooses 4:5, 1:1 or a crop", () => {
    expect(newDraft(SEED, "upload", null).aspect).toBe("original");
    expect(newDraft(SEED, "photo", null).aspect).toBe("original");
    expect(newDraft(SEED, "brand", collab()).aspect).toBe("original");
    // A restored caption brings no shape with it: the draft starts at Original as well.
    const restored = newDraft({ ...SEED, caption: "Kept", restored: true }, "upload", null);
    expect(restored.aspect).toBe("original");
    expect(restored.crops).toEqual({});
  });

  it("the composer a pick opens from the launcher starts at Original", () => {
    const { flow } = toComposer(ok({ media: [photo({ width: 3000, height: 2000 })] }));
    expect((flow as ComposingFlow).draft.aspect).toBe("original");
  });
});
