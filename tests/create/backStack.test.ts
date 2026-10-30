// Android back for the create flow (src/lib/android/backStack.ts), against a fake History that
// queues traversals the way a browser does (pushState is immediate, go() lands later as a
// popstate), a plain EventTarget for the window, and a fake CloseWatcher. The "router" is a
// popstate listener added after the stack's: it must never see a pop the flow owns.
import { describe, expect, it } from "vitest";
import {
  BACK_STATE_KEY,
  createBackStack,
  type BackEvent,
  type CloseWatcherLike,
  type EntryLayer,
} from "../../src/lib/android/backStack";

type Traversal = { delta: number; visual: boolean };

class FakeHistory {
  entries: Array<{ state: unknown }> = [{ state: { __TSR_index: 0, key: "home" } }];
  index = 0;
  pushes = 0;
  gos: number[] = [];
  exited = false;
  private queue: Traversal[] = [];

  constructor(private readonly win: EventTarget) {}

  get state(): unknown {
    return this.entries[this.index]!.state;
  }

  pushState(data: unknown) {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ state: structuredClone(data) });
    this.index++;
    this.pushes++;
  }

  go(delta: number) {
    this.gos.push(delta);
    this.queue.push({ delta, visual: false });
  }

  /** Android back reaching history (no CloseWatcher took it). */
  userBack(visual = false) {
    this.queue.push({ delta: -1, visual });
  }

  /** Lands every queued traversal, in order, each as one popstate. */
  flush() {
    while (this.queue.length > 0) {
      const t = this.queue.shift()!;
      const next = this.index + t.delta;
      if (next < 0) {
        // Back from the first entry leaves the app.
        this.exited = true;
        continue;
      }
      this.index = next;
      const e = Object.assign(new Event("popstate"), {
        state: this.state,
        hasUAVisualTransition: t.visual,
      });
      this.win.dispatchEvent(e);
    }
  }

  /** The depth marks of the entries above home, bottom first. */
  marks(): Array<{ t: string; d: number }> {
    return this.entries
      .slice(1, this.index + 1)
      .map((e) => (e.state as Record<string, { t: string; d: number }>)[BACK_STATE_KEY]!);
  }
}

class FakeCloseWatcher implements CloseWatcherLike {
  static all: FakeCloseWatcher[] = [];
  onclose: ((e: Event) => void) | null = null;
  destroyed = false;
  closed = false;
  constructor() {
    FakeCloseWatcher.all.push(this);
  }
  destroy() {
    this.destroyed = true;
  }
  /** What Android back does to the newest active watcher. */
  fire() {
    this.closed = true;
    this.onclose?.(new Event("close"));
  }
}

const activeWatcher = () => FakeCloseWatcher.all.find((w) => !w.destroyed && !w.closed) ?? null;

function setup(opts: { closeWatcher?: boolean; armed?: boolean; stale?: number } = {}) {
  FakeCloseWatcher.all = [];
  const win = new EventTarget();
  const root = new EventTarget();
  const history = new FakeHistory(win);
  // A page reloaded on the flow's own entries (Android killed the renderer, or discarded the tab):
  // Chrome keeps them, marks and all, and the new page starts on the top one.
  for (let d = 1; d <= (opts.stale ?? 0); d++) {
    history.entries.push({
      state: { __TSR_index: 0, key: "home", [BACK_STATE_KEY]: { t: "old", d } },
    });
    history.index++;
  }
  const backs: BackEvent[] = [];
  const deferred: Array<() => void> = [];
  let tokens = 0;
  const stack = createBackStack({
    history,
    target: win,
    root,
    closeWatcher: opts.closeWatcher ? FakeCloseWatcher : null,
    onBack: (e) => backs.push(e),
    armed: opts.armed ?? true,
    newToken: () => `tok${++tokens}`,
    defer: (run) => deferred.push(run),
  });
  let routerSaw = 0;
  win.addEventListener("popstate", () => routerSaw++);
  /** Lands the queued traversals, then what the stack deferred past them. */
  const settle = () => {
    history.flush();
    while (deferred.length > 0) deferred.shift()!();
  };
  const tap = () => root.dispatchEvent(new Event("pointerdown"));
  const key = () => root.dispatchEvent(new Event("keydown"));
  /** Android back: a live CloseWatcher takes it first, otherwise history does. */
  const androidBack = (visual = false) => {
    const w = activeWatcher();
    if (w) w.fire();
    else history.userBack(visual);
    settle();
  };
  return {
    win,
    history,
    stack,
    backs,
    deferred,
    settle,
    tap,
    key,
    androidBack,
    routerSaw: () => routerSaw,
    layers: () => stack.snapshot().layers,
  };
}

const LC: EntryLayer[] = ["launcher", "composer"];
const LCG: EntryLayer[] = ["launcher", "composer", "guard"];

describe("pushes", () => {
  it("are made only while a gesture allows them", () => {
    const t = setup({ armed: false });
    t.stack.sync(["launcher"]);
    expect(t.history.pushes).toBe(0);
    expect(t.stack.snapshot().short).toBe(true);

    t.tap();
    expect(t.history.pushes).toBe(1);
    expect(t.stack.snapshot()).toMatchObject({ depth: 1, short: false, armed: true });
  });

  it("a key press arms them too", () => {
    const t = setup({ armed: false });
    t.stack.sync(["launcher"]);
    t.key();
    expect(t.history.pushes).toBe(1);
  });

  it("gesture() arms them from a tap handler outside the root", () => {
    const t = setup({ armed: false });
    t.stack.gesture();
    t.stack.sync(LC);
    expect(t.history.pushes).toBe(2);
  });

  it("keep the URL's router state and add the flow's mark", () => {
    const t = setup();
    t.stack.sync(LC);
    expect(t.history.state).toMatchObject({ __TSR_index: 0, key: "home" });
    expect(t.history.marks()).toEqual([
      { t: "tok1", d: 1 },
      { t: "tok1", d: 2 },
    ]);
  });

  it("are never made after a back until the next touch", () => {
    const t = setup();
    t.stack.sync([...LC, "typeMenu"]);
    t.androidBack();
    expect(t.backs).toEqual([{ layer: "typeMenu", animate: true }]);
    t.stack.sync([...LC, "adjust"]);
    expect(t.history.pushes).toBe(3);
    expect(t.stack.snapshot()).toMatchObject({ depth: 2, short: true, armed: false });

    t.tap();
    expect(t.history.pushes).toBe(4);
    expect(t.stack.snapshot()).toMatchObject({ depth: 3, short: false });
  });
});

describe("one back closes one visible layer", () => {
  it("an in-composer layer, then the clean composer, then the launcher", () => {
    const t = setup();
    t.stack.sync([...LC, "cover"]);
    t.androidBack();
    t.androidBack();
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["cover", "composer", "launcher"]);
    expect(t.layers()).toEqual([]);
    expect(t.history.index).toBe(0);
    expect(t.history.exited).toBe(false);
  });

  it("the composer opened from Collabs closes the flow", () => {
    const t = setup();
    t.stack.sync(["composer"]);
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["composer"]);
    expect(t.history.index).toBe(0);
  });

  it("a dialog without an entry closes, and its entry comes back at the next touch", () => {
    const t = setup();
    t.stack.sync(LC, { dialog: true });
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["dialog"]);
    expect(t.stack.snapshot()).toMatchObject({ layers: LC, dialog: false, depth: 1, short: true });
    t.tap();
    expect(t.stack.snapshot()).toMatchObject({ depth: 2, short: false });
  });

  it("no pop the flow owns reaches the router", () => {
    const t = setup();
    t.stack.sync([...LC, "preview"]);
    t.androidBack();
    t.androidBack();
    t.androidBack();
    expect(t.routerSaw()).toBe(0);
  });
});

describe("spare entries", () => {
  it("a cancelled picker leaves the composer's entry, and the next pick reuses it", () => {
    const t = setup();
    t.stack.sync(["launcher"]);
    t.stack.sync(LC); // Upload: pushed inside the tap, before input.click()
    expect(t.history.pushes).toBe(2);
    t.stack.sync(["launcher"]); // picker cancelled
    expect(t.history.gos).toEqual([]);
    expect(t.stack.snapshot().depth).toBe(2);

    t.stack.sync(LC); // Upload again
    expect(t.history.pushes).toBe(2);
  });

  it("the next back closes the launcher and takes the spare off with one swallowed pop", () => {
    const t = setup();
    t.stack.sync(LC);
    t.stack.sync(["launcher"]);
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["launcher"]);
    expect(t.history.gos).toEqual([-1]);
    expect(t.history.index).toBe(0);
    expect(t.stack.snapshot()).toMatchObject({ depth: 0, swallow: 0, layers: [] });
    expect(t.routerSaw()).toBe(0);
  });
});

describe("the guard and the discard sheet without CloseWatcher", () => {
  it("a dirty draft keeps a reserve entry above its layers", () => {
    const t = setup();
    t.stack.sync(LC);
    expect(t.history.pushes).toBe(2);
    t.stack.sync(LCG); // the first edit: the guard and the reserve, in the same gesture
    expect(t.history.marks().map((m) => m.d)).toEqual([1, 2, 3, 4]);
    expect(t.stack.snapshot()).toMatchObject({ depth: 4, short: false });
  });

  it("back on a dirty composer opens the discard sheet; back on the sheet keeps editing", () => {
    const t = setup();
    t.stack.sync(LCG);
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["guard"]);
    // The reserve went; the guard's entry stays under the sheet.
    expect(t.stack.snapshot()).toMatchObject({ layers: LC, discard: true, depth: 3 });

    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["guard", "discard"]);
    expect(t.stack.snapshot()).toMatchObject({
      layers: LCG,
      discard: false,
      depth: 2,
      short: true,
    });
  });

  it("three backs from a dirty composer with no touches never leave home", () => {
    const t = setup();
    t.stack.sync(LCG);
    t.androidBack();
    t.androidBack();
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["guard", "discard", "guard"]);
    expect(t.stack.snapshot().discard).toBe(true);
    expect(t.history.index).toBe(1);
    expect(t.history.exited).toBe(false);
    expect(t.routerSaw()).toBe(0);
  });

  it("with no touches at all, the fourth back keeps editing and only the fifth can leave", () => {
    const t = setup();
    t.stack.sync(LCG);
    for (let i = 0; i < 4; i++) t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["guard", "discard", "guard", "discard"]);
    // Keep editing with the draft on screen, and no entry left to stop the next back.
    expect(t.stack.snapshot()).toMatchObject({ layers: LCG, discard: false, depth: 0 });
    expect(t.history.exited).toBe(false);
    t.androidBack();
    expect(t.history.exited).toBe(true);
    expect(t.backs).toHaveLength(4);
  });

  it("any touch between backs puts the entries back, so back never runs out", () => {
    const t = setup();
    t.stack.sync(LCG);
    for (let i = 0; i < 12; i++) {
      t.androidBack();
      t.tap();
    }
    expect(t.backs.map((b) => b.layer)).toEqual(Array(6).fill(["guard", "discard"]).flat());
    expect(t.stack.snapshot()).toMatchObject({ layers: LCG, depth: 4, short: false });
    expect(t.history.exited).toBe(false);
    expect(t.routerSaw()).toBe(0);
  });

  it("the next touch pushes the missing entries back", () => {
    const t = setup();
    t.stack.sync(LCG);
    t.androidBack();
    t.androidBack();
    t.stack.sync(LCG); // the flow agrees: Keep editing
    expect(t.history.pushes).toBe(4);
    t.tap();
    expect(t.history.pushes).toBe(6);
    expect(t.history.marks().map((m) => m.d)).toEqual([1, 2, 3, 4]);
    expect(t.stack.snapshot().short).toBe(false);
  });
});

describe("the guard and the discard sheet with CloseWatcher", () => {
  it("back on the sheet fires the watcher and leaves history alone", () => {
    const t = setup({ closeWatcher: true });
    t.stack.sync(LCG);
    t.androidBack();
    expect(t.stack.snapshot().discard).toBe(true);
    expect(activeWatcher()).not.toBeNull();
    const index = t.history.index;

    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["guard", "discard"]);
    expect(t.history.index).toBe(index);
    expect(t.stack.snapshot()).toMatchObject({ layers: LCG, discard: false, short: true });
    expect(activeWatcher()).toBeNull();

    t.tap();
    expect(t.stack.snapshot()).toMatchObject({ depth: 4, short: false });
  });

  it("a sheet opened by a tap holds a watcher until it closes", () => {
    const t = setup({ closeWatcher: true });
    t.stack.sync(LCG);
    t.stack.sync(LC, { discard: true });
    const w = activeWatcher();
    expect(w).not.toBeNull();
    t.stack.sync(["launcher"]); // Discard
    expect(w!.destroyed).toBe(true);
    expect(t.stack.snapshot().discard).toBe(false);
  });

  it("three backs from a dirty composer with no touches never leave home", () => {
    const t = setup({ closeWatcher: true });
    t.stack.sync(LCG);
    t.androidBack();
    t.androidBack();
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["guard", "discard", "guard"]);
    expect(t.history.index).toBeGreaterThan(0);
    expect(t.history.exited).toBe(false);
  });

  it("with no touches at all, eight backs alternate the sheet and Keep editing; the ninth can leave", () => {
    const t = setup({ closeWatcher: true });
    t.stack.sync(LCG);
    for (let i = 0; i < 8; i++) t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(Array(4).fill(["guard", "discard"]).flat());
    expect(t.stack.snapshot()).toMatchObject({ layers: LCG, discard: false, depth: 0 });
    expect(t.history.exited).toBe(false);
    t.androidBack();
    expect(t.history.exited).toBe(true);
  });
});

describe("the queue", () => {
  it("a push asked for while a swallowed pop is on its way waits for it", () => {
    const t = setup();
    t.stack.sync(LCG);
    t.stack.sync([]); // closed by a tap
    expect(t.history.gos).toEqual([-4]);
    t.stack.sync(["launcher"]); // opened again before the pop landed
    expect(t.history.pushes).toBe(4);

    t.history.flush();
    // Not inside the popstate listener: right after it.
    expect(t.history.pushes).toBe(4);
    expect(t.deferred).toHaveLength(1);
    t.settle();
    expect(t.history.pushes).toBe(5);
    expect(t.history.index).toBe(1);
    expect(t.history.marks().map((m) => m.d)).toEqual([1]);
    expect(t.routerSaw()).toBe(0);
  });

  it("by default the deferred push waits for the next task, outside popstate", async () => {
    const win = new EventTarget();
    const history = new FakeHistory(win);
    const stack = createBackStack({
      history,
      target: win,
      closeWatcher: null,
      onBack: () => {},
      armed: true,
    });
    stack.sync(["launcher"]);
    stack.sync([]);
    stack.sync(["launcher"]); // opened again before the clean-up pop landed
    history.flush();
    // Not in the popstate dispatch, nor in the microtasks right after it.
    expect(history.pushes).toBe(1);
    await Promise.resolve();
    expect(history.pushes).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(history.pushes).toBe(2);
    expect(stack.snapshot()).toMatchObject({ depth: 1, short: false });
    stack.destroy();
  });

  it("swallowed pops are never reported as backs", () => {
    const t = setup();
    t.stack.sync(LC);
    t.stack.sync([]);
    t.history.flush();
    expect(t.backs).toEqual([]);
    expect(t.routerSaw()).toBe(0);
  });
});

describe("leaving the flow", () => {
  it("the handoff after Post takes every entry off with one swallowed pop", () => {
    const t = setup();
    t.stack.sync(LCG);
    t.stack.sync([]);
    t.history.flush();
    // The layers' entries and the dirty draft's reserve.
    expect(t.history.gos).toEqual([-4]);
    expect(t.history.index).toBe(0);
    expect(t.stack.snapshot()).toMatchObject({ depth: 0, swallow: 0, layers: [] });
    expect(t.backs).toEqual([]);
    expect(t.routerSaw()).toBe(0);
  });

  it("a route change forgets the flow without touching history", () => {
    const t = setup();
    t.stack.sync(LCG);
    t.stack.forget();
    expect(t.history.gos).toEqual([]);
    expect(t.stack.snapshot()).toMatchObject({ depth: 0, layers: [] });
    // The old entries are no longer the flow's: a pop onto them goes to the router.
    t.history.userBack();
    t.history.flush();
    expect(t.routerSaw()).toBe(1);
    expect(t.backs).toEqual([]);
  });

  it("a new session marks its entries with a new token", () => {
    const t = setup();
    t.stack.sync(["launcher"]);
    t.stack.sync([]);
    t.history.flush();
    t.stack.sync(["launcher"]);
    expect(t.history.marks()).toEqual([{ t: "tok2", d: 1 }]);
  });

  it("a pop with none of the flow's entries current is not the flow's", () => {
    const t = setup();
    t.history.pushState({ key: "other" });
    t.history.userBack();
    t.history.flush();
    expect(t.routerSaw()).toBe(1);
    expect(t.backs).toEqual([]);
  });

  it("a clean-up pop still on its way when the flow unmounts is swallowed, then the listener goes", () => {
    const t = setup();
    t.stack.sync(LC);
    t.stack.sync([]);
    t.stack.destroy();
    t.history.flush();
    expect(t.history.index).toBe(0);
    expect(t.routerSaw()).toBe(0);
    t.history.pushState({ key: "next" });
    t.history.userBack();
    t.history.flush();
    expect(t.routerSaw()).toBe(1);
    expect(t.backs).toEqual([]);
  });

  it("after destroy, nothing is stopped or pushed", () => {
    const t = setup({ closeWatcher: true });
    t.stack.sync(LC, { discard: true });
    const w = activeWatcher();
    t.stack.destroy();
    expect(w!.destroyed).toBe(true);
    t.history.userBack();
    t.history.flush();
    expect(t.routerSaw()).toBe(1);
    t.stack.sync([...LC, "adjust"]);
    // The two layers and the reserve, pushed before destroy; nothing after.
    expect(t.history.pushes).toBe(3);
  });
});

describe("predictive back", () => {
  it("skips the flow's own exit animation when Chrome drew one", () => {
    const t = setup();
    t.stack.sync([...LC, "adjust"]);
    t.androidBack(true);
    t.androidBack();
    expect(t.backs).toEqual([
      { layer: "adjust", animate: false },
      { layer: "composer", animate: true },
    ]);
  });
});

describe("entries a reloaded page left behind", () => {
  it("the recovery launcher reuses them, and the first back closes it", () => {
    const t = setup({ armed: false, stale: 2 });
    expect(t.stack.snapshot()).toMatchObject({ depth: 2, token: "old" });
    // The flow is closed while the session loads: the entries wait for the boot.
    t.stack.sync([]);
    expect(t.history.gos).toEqual([]);
    t.stack.sync(["launcher"]);
    expect(t.history.pushes).toBe(0);
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["launcher"]);
    expect(t.history.index).toBe(0);
    expect(t.routerSaw()).toBe(0);
    expect(t.history.exited).toBe(false);
  });

  it("the X closes the launcher and takes them all off", () => {
    const t = setup({ armed: false, stale: 3 });
    t.stack.sync([]);
    t.stack.sync(["launcher"]);
    t.tap();
    t.stack.sync([]);
    t.settle();
    expect(t.history.gos).toEqual([-3]);
    expect(t.history.index).toBe(0);
    expect(t.routerSaw()).toBe(0);
  });

  it("a flow that stays closed takes them off with one swallowed pop, so the next back is the page's", () => {
    const t = setup({ armed: false, stale: 4 });
    t.stack.sync([]);
    t.stack.dropStale();
    t.settle();
    expect(t.history.gos).toEqual([-4]);
    expect(t.history.index).toBe(0);
    expect(t.routerSaw()).toBe(0);
    t.history.userBack();
    t.settle();
    expect(t.history.exited).toBe(true);
  });

  it("a touch before the flow has booted takes them off too", () => {
    const touched = setup({ armed: false, stale: 3 });
    touched.stack.sync([]);
    touched.tap();
    touched.settle();
    expect(touched.history.gos).toEqual([-3]);
    expect(touched.history.index).toBe(0);
  });

  it("a back before the flow has booted takes only its own entry; a flow that stays closed drops the rest", () => {
    const backed = setup({ armed: false, stale: 3 });
    backed.stack.sync([]);
    backed.androidBack();
    expect(backed.history.index).toBe(2);
    expect(backed.history.gos).toEqual([]);
    expect(backed.backs).toEqual([]);
    expect(backed.routerSaw()).toBe(0);
    backed.stack.dropStale();
    backed.settle();
    expect(backed.history.gos).toEqual([-2]);
    expect(backed.history.index).toBe(0);
    expect(backed.routerSaw()).toBe(0);
    backed.history.userBack();
    backed.settle();
    expect(backed.history.exited).toBe(true);
  });

  it("…and the recovery launcher that opens after it still closes on the next back", () => {
    const t = setup({ armed: false, stale: 2 });
    t.stack.sync([]);
    t.androidBack();
    expect(t.history.index).toBe(1);
    // The session resolved: the recovery launcher reuses the entry that is left.
    t.stack.sync(["launcher"]);
    expect(t.history.pushes).toBe(0);
    t.androidBack();
    expect(t.backs.map((b) => b.layer)).toEqual(["launcher"]);
    expect(t.history.index).toBe(0);
    expect(t.routerSaw()).toBe(0);
    expect(t.history.exited).toBe(false);
  });

  it("a page whose current entry has no mark adopts nothing", () => {
    const t = setup({ armed: false });
    expect(t.stack.snapshot()).toMatchObject({ depth: 0, token: "" });
  });
});
