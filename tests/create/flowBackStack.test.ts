// The flow machine (src/components/create/createMachine.ts) driving the back stack
// (src/lib/android/backStack.ts) the way the flow's UI wires them: after every event the stack is
// synced to `backLayers(flow)` and `backOverlay(flow)`, and every back the stack reports goes to the
// machine as BACK. Android back must close exactly one visible layer, never reach the router and
// never leave the app, whichever way the two models meet.
import { describe, expect, it } from "vitest";
import {
  CLOSED,
  backLayers,
  backOverlay,
  step,
  type CreateEvent,
  type MachineEnv,
} from "../../src/components/create/createMachine";
import type { Flow } from "../../src/components/create/types";
import {
  BACK_STATE_KEY,
  createBackStack,
  type CloseWatcherLike,
} from "../../src/lib/android/backStack";
import type { PickOutcome } from "../../src/lib/create/validatePicked";
import { ME, SEED, photo, video } from "./fixtures";

const ENV: MachineEnv = { me: ME, holdToUpload: true };
const FILE = new File([new Uint8Array(4)], "a.jpg", { type: "image/jpeg" });
const OK: PickOutcome = {
  status: "ok",
  kind: "Photo",
  media: [photo({ key: "a" })],
  notes: [],
  contentType: null,
};

/** A history that lands go() and Android back later, as one popstate each, like a browser. */
class FakeHistory {
  entries: unknown[] = [{ __TSR_index: 0, key: "home" }];
  index = 0;
  exited = false;
  private queue: number[] = [];

  constructor(private readonly win: EventTarget) {}

  get state(): unknown {
    return this.entries[this.index];
  }

  pushState(data: unknown) {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(structuredClone(data));
    this.index++;
  }

  go(delta: number) {
    this.queue.push(delta);
  }

  back() {
    this.queue.push(-1);
  }

  flush() {
    while (this.queue.length > 0) {
      const next = this.index + this.queue.shift()!;
      if (next < 0) {
        this.exited = true;
        continue;
      }
      this.index = next;
      this.win.dispatchEvent(new Event("popstate"));
    }
  }

  /** Our entries above home. */
  ours(): number {
    return this.entries
      .slice(1, this.index + 1)
      .filter((s) => !!(s as Record<string, unknown>)[BACK_STATE_KEY]).length;
  }
}

class FakeCloseWatcher implements CloseWatcherLike {
  static all: FakeCloseWatcher[] = [];
  onclose: ((e: Event) => void) | null = null;
  done = false;
  constructor() {
    FakeCloseWatcher.all.push(this);
  }
  destroy() {
    this.done = true;
  }
  fire() {
    this.done = true;
    this.onclose?.(new Event("close"));
  }
}

function setup(opts: { closeWatcher?: boolean } = {}) {
  FakeCloseWatcher.all = [];
  const win = new EventTarget();
  const root = new EventTarget();
  const history = new FakeHistory(win);
  const deferred: Array<() => void> = [];
  let flow: Flow = CLOSED;
  let routerSaw = 0;

  const send = (event: CreateEvent) => {
    flow = step(flow, event, ENV).flow;
    stack.sync(backLayers(flow), backOverlay(flow));
  };
  const stack = createBackStack({
    history,
    target: win,
    root,
    closeWatcher: opts.closeWatcher ? FakeCloseWatcher : null,
    onBack: () => send({ type: "BACK" }),
    newToken: () => "tok",
    defer: (run) => deferred.push(run),
  });
  win.addEventListener("popstate", () => routerSaw++);

  const settle = () => {
    do {
      history.flush();
      while (deferred.length > 0) deferred.shift()!();
    } while (deferred.length > 0);
  };
  return {
    history,
    flow: () => flow,
    routerSaw: () => routerSaw,
    /** A tap or keystroke on the flow, then what it sends. */
    tap(...events: CreateEvent[]) {
      root.dispatchEvent(new Event("pointerdown"));
      for (const e of events) send(e);
      settle();
    },
    /** Something that is not a gesture (the picker returning, the files read). */
    send(...events: CreateEvent[]) {
      for (const e of events) send(e);
      settle();
    },
    androidBack() {
      const w = FakeCloseWatcher.all.find((x) => !x.done);
      if (w) w.fire();
      else history.back();
      settle();
    },
  };
}

/** + → Upload → a photo picked and read: the composer over the launcher. */
function toComposer(t: ReturnType<typeof setup>) {
  t.tap({ type: "OPEN", source: "fab" });
  t.tap({ type: "PICK", intent: "upload" });
  t.send({ type: "FILES", files: [FILE] }, { type: "INSPECTED", outcome: OK, seed: SEED });
  expect(t.flow()).toMatchObject({ s: "composing", layer: null });
  expect(t.history.ours()).toBe(2);
}

describe("the flow and the back stack together", () => {
  it("a cancelled picker leaves a spare; one back closes the launcher and clears it", () => {
    const t = setup();
    t.tap({ type: "OPEN", source: "fab" });
    t.tap({ type: "PICK", intent: "upload" });
    t.send({ type: "PICKER_CANCEL" });
    expect(t.flow()).toMatchObject({ s: "launcher" });
    expect(t.history.ours()).toBe(2);

    t.androidBack();
    expect(t.flow()).toEqual(CLOSED);
    expect(t.history.index).toBe(0);
    expect(t.history.exited).toBe(false);
    expect(t.routerSaw()).toBe(0);
  });

  it("each back closes one layer: a menu, then the composer, then the launcher", () => {
    const t = setup();
    toComposer(t);
    t.tap({ type: "OPEN_LAYER", layer: "typeMenu" });
    expect(t.history.ours()).toBe(3);

    t.androidBack();
    expect(t.flow()).toMatchObject({ s: "composing", layer: null });
    t.androidBack();
    expect(t.flow()).toMatchObject({ s: "launcher" });
    t.androidBack();
    expect(t.flow()).toEqual(CLOSED);
    expect(t.history.index).toBe(0);
    expect(t.history.exited).toBe(false);
    expect(t.routerSaw()).toBe(0);
  });

  for (const closeWatcher of [false, true]) {
    it(`dirty: back opens discard, back keeps editing, never leaving home (CloseWatcher ${closeWatcher})`, () => {
      const t = setup({ closeWatcher });
      toComposer(t);
      t.tap({ type: "EDIT", patch: { caption: "Sunday market" } });
      // The guard and the dirty draft's reserve.
      expect(t.history.ours()).toBe(4);

      t.androidBack();
      expect(t.flow()).toMatchObject({ s: "composing", layer: "discard" });
      t.androidBack();
      expect(t.flow()).toMatchObject({ s: "composing", layer: null });
      expect((t.flow() as { draft: { caption: string } }).draft.caption).toBe("Sunday market");

      // The next touch puts back whatever the keep-editing back used up.
      t.tap();
      expect(t.history.ours()).toBe(4);
      t.androidBack();
      expect(t.flow()).toMatchObject({ layer: "discard" });

      t.tap({ type: "DISCARD" });
      expect(t.flow()).toMatchObject({ s: "launcher" });
      t.androidBack();
      expect(t.flow()).toEqual(CLOSED);
      expect(t.history.index).toBe(0);
      expect(t.history.exited).toBe(false);
      expect(t.routerSaw()).toBe(0);
    });
  }

  it("the first-post dialog closes on back and the composer stays", () => {
    const t = setup();
    toComposer(t);
    t.tap({ type: "SUBMIT", needsAck: true });
    expect(t.flow()).toMatchObject({ layer: "ack" });
    t.androidBack();
    expect(t.flow()).toMatchObject({ s: "composing", layer: null });
    t.tap();
    expect(t.history.ours()).toBe(2);
    expect(t.routerSaw()).toBe(0);
  });

  it("back on the mixed dialog returns to the launcher, which one more back closes", () => {
    const t = setup();
    t.tap({ type: "OPEN", source: "fab" });
    t.tap({ type: "PICK", intent: "upload" });
    const mixed: PickOutcome = {
      status: "mixed",
      photos: [photo({ key: "p" })],
      videos: [video({ key: "v" })],
      notes: [],
    };
    t.send({ type: "FILES", files: [FILE] }, { type: "INSPECTED", outcome: mixed, seed: SEED });
    expect(t.flow()).toMatchObject({ s: "composing", layer: "mixed" });
    expect(backOverlay(t.flow())).toEqual({ discard: false, dialog: true });

    t.androidBack();
    expect(t.flow()).toMatchObject({ s: "launcher" });
    expect(t.history.ours()).toBe(1);
    t.androidBack();
    expect(t.flow()).toEqual(CLOSED);
    expect(t.history.index).toBe(0);
    expect(t.history.exited).toBe(false);
    expect(t.routerSaw()).toBe(0);
  });

  it("Post hands off and takes every flow entry off history", () => {
    const t = setup();
    toComposer(t);
    t.tap({ type: "EDIT", patch: { caption: "Fresh" } }, { type: "SUBMIT", needsAck: false });
    expect(t.flow()).toMatchObject({ s: "handoff" });
    expect(t.history.index).toBe(0);
    t.send({ type: "HANDOFF_DONE" });
    expect(t.flow()).toEqual(CLOSED);
    expect(t.history.exited).toBe(false);
    expect(t.routerSaw()).toBe(0);
  });
});
