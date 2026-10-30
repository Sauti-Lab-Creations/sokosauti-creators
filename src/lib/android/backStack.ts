// Android back for the create flow: each back closes exactly one visible layer, and back never
// leaves the app while the flow has entries to give. A generalisation of
// src/components/collab/useBackToClose.ts, which keeps its own API for the collab sheets. Pure: the
// history, the event targets and CloseWatcher are passed in, so tests run it against fakes;
// useBackStack.ts binds it to the page.
//
// Entries. Each layer that back can close owns one history entry, pushed with
// History.prototype.pushState and the same URL and router state plus a mark ({t: token, d: depth}).
// TanStack Router does not observe that pushState, and sees our pops as a "GO 0" to the same
// location, so it never navigates. Entries are positional: the entry at depth d stands for the d-th
// layer, whatever that layer is now, so a layer closed by a tap leaves its entry as a spare for the
// next one.
//
// Gestures. Chrome marks entries pushed without a user gesture as skippable, so entries are pushed
// only while the stack is armed: from a pointerdown or keydown until the next back. A back disarms
// it, and the layers it still lacks ("short") are pushed at the next touch. Nothing is pushed
// inside popstate.
//
// One back. The popstate listener runs in the capture phase and stops every pop the flow owns, so
// the router never sees it. Our own clean-up pops (`swallow`) are dropped. Any other pop closes the
// top visible layer, whichever entry it took off:
//   an open dialog (mixed, first-post ack)  closes it;
//   the discard sheet                       means "Keep editing" (the guard comes back);
//   an in-composer layer                    closes it (Adjust and Cover keep their changes);
//   the guard (the composer is dirty)       opens the discard sheet;
//   the composer, clean                     goes back to the launcher (from Collabs: closes);
//   the launcher                            closes the flow.
// Then the entries above the layers (a spare left by a cancelled picker) come off with one
// swallowed history.go.
//
// The discard sheet has no entry. Where CloseWatcher exists (day-1 check D7), the sheet holds one,
// and back fires its close instead of popping history. Without it, back pops the entry under the
// sheet, which counts as Keep editing and leaves the stack short until the next touch.
//
// The reserve. While the draft is dirty (the guard is up, or the discard sheet is open) one spare
// entry sits above the layers, pushed with the guard and put back at every touch. Back with no
// touches in between alternates the sheet and Keep editing, each taking an entry; the reserve buys
// one more back before nothing is left to stop the next one (Chrome lets nothing be pushed without
// a gesture, so no number of entries makes that impossible).
//
// One queue runs every go() and push, so a push asked for while a swallowed pop is on its way waits
// for it (a tap's activation lasts about 5 s, so the push is still inside the gesture).
//
// A reloaded page. When Android kills the renderer (a camera round trip on a 2 GB phone) or
// discards the tab while the flow is open, Chrome reloads the page on the flow's top entry and
// keeps every entry under it, marks and all. The new stack adopts them (their token and depth):
// the recovery launcher reuses them, so its first back closes it; if the flow stays closed, they
// come off with one swallowed pop once it has booted (`dropStale`), or at the first touch. A back
// while the page is still booting takes off only the entry it popped, so the recovery launcher
// that may follow still has the rest.

/** The key of our mark in history.state. */
export const BACK_STATE_KEY = "__create";

/** Layers inside the composer that a tap opens and back closes. */
export const COMPOSER_LAYERS = ["typeMenu", "aspectMenu", "adjust", "cover", "preview"] as const;
export type ComposerLayer = (typeof COMPOSER_LAYERS)[number];

/** Layers that own a history entry, bottom first. */
export type EntryLayer = "launcher" | "composer" | "guard" | ComposerLayer;

/** What one back closed: an entry layer, the discard sheet, or a dialog without an entry. */
export type BackTarget = EntryLayer | "discard" | "dialog";

export interface BackEvent {
  layer: BackTarget;
  /** False when Chrome already drew a predictive-back transition: skip our own exit animation. */
  animate: boolean;
}

export interface HistoryLike {
  readonly state: unknown;
  go(delta: number): void;
  pushState(data: unknown, unused: string): void;
}

export interface CloseWatcherLike {
  onclose: ((e: Event) => void) | null;
  destroy(): void;
}
export type CloseWatcherCtor = new () => CloseWatcherLike;

export interface BackStackOptions {
  history: HistoryLike;
  /** Gets popstate: the window. */
  target: EventTarget;
  /** Gets the pointerdown and keydown that arm pushes. Defaults to `target`. */
  root?: EventTarget | null;
  /** CloseWatcher, or null when the browser has none. Defaults to the global one. */
  closeWatcher?: CloseWatcherCtor | null;
  /** Called after each back, with the layer it closed. The flow sends BACK to its machine. */
  onBack: (e: BackEvent) => void;
  /** Whether a gesture is in progress when the stack is made (default false). */
  armed?: boolean;
  /** Makes the token that marks one session's entries (default random). */
  newToken?: () => string;
  /**
   * Runs `run` after the current task (default setTimeout 0). A push that waited for a swallowed
   * pop runs through it, so nothing is pushed while popstate is being dispatched.
   */
  defer?: (run: () => void) => void;
}

export interface SyncOptions {
  /** The discard sheet is open (it has no entry; it holds the CloseWatcher). */
  discard?: boolean;
  /** A dialog without an entry is open (mixed selection, first-post acknowledgement). */
  dialog?: boolean;
}

export interface BackStackSnapshot {
  layers: EntryLayer[];
  discard: boolean;
  dialog: boolean;
  /** Our entries now on the history stack. */
  depth: number;
  /** Clean-up pops on their way. */
  swallow: number;
  armed: boolean;
  /** Fewer entries than layers (and the reserve): the rest are pushed at the next touch. */
  short: boolean;
  token: string;
}

export interface BackStack {
  /**
   * The layers the flow shows now, bottom first, and which entry-less overlay is open. Pushes the
   * missing entries when armed. An empty list closes the flow (a tap, or the handoff after Post):
   * every entry comes off with one swallowed pop. A shorter list keeps the extra entries (the next
   * layer reuses a spare; the next back takes off what is left over). Call it inside the tap that
   * opens a layer, before input.click(), and again from an effect.
   */
  sync(layers: readonly EntryLayer[], opts?: SyncOptions): void;
  /** A user gesture happened (the pointerdown and keydown listeners also catch them). */
  gesture(): void;
  /**
   * The route changed while the flow was open: forget the flow's layers and entries without any
   * history work. Clean-up pops already on their way are still swallowed.
   */
  forget(): void;
  /**
   * The flow booted and stays closed: entries a reloaded page left (adopted when the stack was made)
   * come off with one swallowed pop. Nothing happens when there are none, or the flow reused them.
   */
  dropStale(): void;
  /** Removes the listeners and the CloseWatcher (the flow unmounted). */
  destroy(): void;
  snapshot(): BackStackSnapshot;
}

type CloseWatcherGlobal = typeof globalThis & { CloseWatcher?: CloseWatcherCtor };

function randomToken(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** The flow's mark on a history entry's state, or null. */
function markOf(state: unknown): { t: string; d: number } | null {
  if (!state || typeof state !== "object") return null;
  const mark = (state as Record<string, unknown>)[BACK_STATE_KEY];
  if (!mark || typeof mark !== "object") return null;
  const { t, d } = mark as { t?: unknown; d?: unknown };
  return typeof t === "string" && t && typeof d === "number" && d > 0 ? { t, d } : null;
}

export function createBackStack(o: BackStackOptions): BackStack {
  const Watcher =
    o.closeWatcher === undefined
      ? ((globalThis as CloseWatcherGlobal).CloseWatcher ?? null)
      : o.closeWatcher;
  const root = o.root ?? o.target;
  const newToken = o.newToken ?? randomToken;
  const defer = o.defer ?? ((run: () => void) => void setTimeout(run, 0));
  // Listener options as an object: Node's EventTarget (the tests) ignores a boolean on remove.
  const capture = { capture: true } as const;

  // Set when a session starts (the first layer after none), so "" never matches an entry; or taken
  // from the entries a reloaded page left (`stale` until the flow reuses or drops them).
  const left = markOf(o.history.state);
  let token = left?.t ?? "";
  let stale = left !== null;
  let layers: EntryLayer[] = [];
  let discard = false;
  let dialog = false;
  let depth = left?.d ?? 0;
  let swallow = 0;
  let armed = o.armed ?? false;
  let watcher: CloseWatcherLike | null = null;
  let attached = true;
  const queue: Array<() => void> = [];

  const push = (state: unknown) => {
    if (typeof History !== "undefined" && o.history instanceof History) {
      History.prototype.pushState.call(o.history, state, "");
    } else {
      o.history.pushState(state, "");
    }
  };

  /** The d of the current entry when it is one of ours, else 0. */
  const currentDepth = (): number => {
    const mark = markOf(o.history.state);
    return mark && mark.t === token ? mark.d : 0;
  };

  const pump = () => {
    while (attached && swallow === 0 && queue.length > 0) queue.shift()!();
  };

  /** The entries the flow wants: one per layer, and the reserve while the draft is dirty. */
  const target = () => layers.length + (discard || layers.includes("guard") ? 1 : 0);

  /** Takes off the entries above the layers (and the reserve), as one swallowed pop. */
  const trim = () => {
    queue.push(() => {
      const extra = depth - target();
      if (extra <= 0) return;
      swallow++;
      o.history.go(-extra);
    });
    pump();
  };

  /** Pushes the entries the layers lack, if a gesture allows it. */
  const fill = () => {
    queue.push(() => {
      if (!armed) return;
      while (depth < target()) {
        depth++;
        const base = o.history.state && typeof o.history.state === "object" ? o.history.state : {};
        push({ ...base, [BACK_STATE_KEY]: { t: token, d: depth } });
      }
    });
    pump();
  };

  const setDiscard = (on: boolean) => {
    discard = on;
    if (on && !watcher && Watcher) {
      try {
        const w = new Watcher();
        w.onclose = () => {
          if (watcher !== w) return;
          watcher = null;
          onWatcherClose();
        };
        watcher = w;
      } catch {
        watcher = null;
      }
    } else if (!on && watcher) {
      const w = watcher;
      watcher = null;
      try {
        w.destroy();
      } catch {
        // Already closed by the browser.
      }
    }
  };

  /** Closes the top visible layer in our model; the flow's next sync confirms or corrects it. */
  const closeTop = (): BackTarget | null => {
    if (discard) {
      setDiscard(false);
      if (!layers.includes("guard")) layers = [...layers, "guard"];
      return "discard";
    }
    if (dialog) {
      dialog = false;
      return "dialog";
    }
    const top = layers[layers.length - 1];
    if (!top) return null;
    layers = layers.slice(0, -1);
    if (top === "guard") setDiscard(true);
    return top;
  };

  const onPop = (e: Event) => {
    if (swallow > 0) {
      swallow--;
      e.stopImmediatePropagation();
      if (!attached) {
        // Destroyed while its last clean-up pops were on their way: stop listening after them.
        if (swallow === 0) o.target.removeEventListener("popstate", onPop, capture);
        return;
      }
      depth = currentDepth();
      defer(() => {
        if (depth < target()) fill();
        else pump();
      });
      return;
    }
    // None of our entries was current: a real navigation away from this page, not ours to stop.
    if (!attached || depth === 0) return;
    e.stopImmediatePropagation();
    depth = currentDepth();
    armed = false;
    // A back before the flow has booted on a reloaded page's entries takes only the one it popped:
    // the rest wait for the boot (the recovery launcher reuses them, or dropStale takes them off).
    if (stale && layers.length === 0) return;
    stale = false;
    const closed = closeTop();
    trim();
    if (closed) {
      const visual = (e as Event & { hasUAVisualTransition?: boolean }).hasUAVisualTransition;
      o.onBack({ layer: closed, animate: visual !== true });
    }
  };

  const onWatcherClose = () => {
    armed = false;
    const closed = closeTop();
    if (closed) o.onBack({ layer: closed, animate: true });
  };

  const dropStale = () => {
    if (!stale) return;
    stale = false;
    if (layers.length === 0) trim();
  };

  const onGesture = () => {
    // A touch with the flow still closed: a reloaded page's entries are not going to be reused.
    if (layers.length === 0) dropStale();
    armed = true;
    if (depth < target()) fill();
  };

  o.target.addEventListener("popstate", onPop, capture);
  root.addEventListener("pointerdown", onGesture, capture);
  root.addEventListener("keydown", onGesture, capture);

  return {
    sync(next, opts) {
      if (!attached) return;
      // A new session once the last one's entries are gone: a fresh token, so a stale entry from an
      // earlier session never counts as ours.
      if (layers.length === 0 && next.length > 0 && depth === 0 && swallow === 0) {
        token = newToken();
      }
      // The flow opened on a reloaded page's entries: they are its own now.
      if (next.length > 0) stale = false;
      layers = [...next];
      dialog = layers.length > 0 && opts?.dialog === true;
      setDiscard(layers.length > 0 && opts?.discard === true);
      // A closed flow on a reloaded page's entries keeps them until it has booted (dropStale).
      if (layers.length === 0) {
        if (!stale) trim();
      } else if (depth < target()) fill();
    },
    gesture: onGesture,
    dropStale,
    forget() {
      queue.length = 0;
      layers = [];
      dialog = false;
      setDiscard(false);
      depth = 0;
      token = "";
      stale = false;
    },
    destroy() {
      if (!attached) return;
      attached = false;
      queue.length = 0;
      setDiscard(false);
      root.removeEventListener("pointerdown", onGesture, capture);
      root.removeEventListener("keydown", onGesture, capture);
      // Our clean-up pops still on their way are swallowed first (onPop then removes itself).
      if (swallow === 0) o.target.removeEventListener("popstate", onPop, capture);
    },
    snapshot: () => ({
      layers: [...layers],
      discard,
      dialog,
      depth,
      swallow,
      armed,
      short: depth < target(),
      token,
    }),
  };
}
