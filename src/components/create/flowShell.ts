// The flow shell's decisions, kept pure so they are tested in node
// (tests/create/flowShell.test.ts): holding +, dragging the launcher down, which brand work the
// launcher offers, which composer state is on screen and how a live post is announced. The
// components (AppShell's + button, Launcher, BrandWorkList, CreateFlow) only wire these to the page.
import { bookingSignals, collabContextFor, type Booking, type DType } from "@/lib/collab/model";
import type { CollabContext, ComposingFlow, Flow, PostKind, ReadingFlow } from "./types";
import { FORMAT_KIND } from "@/lib/vocabulary";

// ---- Holding + (S0) ----

/** Holding + this long opens the photo picker straight away (PLUS_HOLD_TO_UPLOAD). */
export const HOLD_MS = 450;
/** A finger that moves further than this is scrolling, not holding. */
export const HOLD_SLOP_PX = 10;

/** The pointer fields the hold reads. */
export type HoldPointer = {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
};

export type HoldTimers = {
  set: (run: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
};

export type HoldGesture = {
  /** pointerdown on +. Only a touch starts a hold. */
  down(e: HoldPointer): void;
  /** pointermove: moving more than 10 px aborts the hold. Returns true when it aborted. */
  move(e: HoldPointer): boolean;
  /**
   * pointerup. True when the hold passed its threshold and the finger lifted inside +: open the
   * picker now, inside this event.
   */
  up(e: HoldPointer, rect: { left: number; top: number; right: number; bottom: number }): boolean;
  /** pointercancel, or the + went away. */
  cancel(): void;
  /** The click that follows a hold is not a tap: true means swallow it. */
  consumeClick(): boolean;
};

const realTimers: HoldTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** Whether a point is inside a box (the finger lifted on +). */
export function insideRect(
  rect: { left: number; top: number; right: number; bottom: number },
  x: number,
  y: number,
): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/**
 * The hold on + (S0): a touch held for 450 ms without moving 10 px calls `onThreshold` (the tick
 * and the 1.08 scale); lifting inside + then opens the picker. Anything else is a plain tap.
 */
export function createHold(o: { onThreshold: () => void; timers?: HoldTimers }): HoldGesture {
  const timers = o.timers ?? realTimers;
  let start: { id: number; x: number; y: number } | null = null;
  let timer: unknown = null;
  let fired = false;
  let swallow = false;

  const stop = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
    start = null;
  };

  return {
    down(e) {
      stop();
      fired = false;
      swallow = false;
      if (e.pointerType !== "touch") return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY };
      timer = timers.set(() => {
        timer = null;
        fired = true;
        o.onThreshold();
      }, HOLD_MS);
    },
    move(e) {
      if (!start || e.pointerId !== start.id) return false;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) <= HOLD_SLOP_PX) return false;
      swallow = fired;
      stop();
      fired = false;
      return true;
    },
    up(e, rect) {
      if (!start || e.pointerId !== start.id) return false;
      const done = fired && insideRect(rect, e.clientX, e.clientY);
      swallow = fired;
      stop();
      fired = false;
      return done;
    },
    cancel() {
      swallow = swallow || fired;
      stop();
      fired = false;
    },
    consumeClick() {
      const s = swallow;
      swallow = false;
      return s;
    },
  };
}

// ---- Dragging the launcher down (S1) ----

/** Past this share of the sheet's height, a drag dismisses it. */
export const DISMISS_FRACTION = 0.3;
/** Faster than this (px per ms, downwards), a drag dismisses it whatever the distance. */
export const DISMISS_VELOCITY = 0.5;

/** Whether a drag down the launcher's handle ends by closing it. */
export function dragDismisses(d: { dy: number; height: number; velocity: number }): boolean {
  if (d.dy <= 0) return false;
  return d.dy > d.height * DISMISS_FRACTION || d.velocity > DISMISS_VELOCITY;
}

// ---- Brand work (S1-b) ----

/** The launcher's bookings query: the Collabs page's key, so both share one cache entry. */
export function brandWorkKey(userId: string | null | undefined) {
  return ["collab", "bookings", userId] as const;
}

/** The launcher never waits on the bookings; data up to a minute old is shown as it is. */
export const BRAND_WORK_STALE_MS = 60_000;

/** At most this many bookings show in the launcher. */
export const BRAND_WORK_MAX = 2;

/** One booking the creator still owes work on. */
export type BrandWorkItem = {
  booking: Booking;
  collab: CollabContext;
  /** The first deliverable type with items left. */
  type: PostKind | "Post";
  left: number;
  count: number;
};

/** The kind each format books (src/lib/vocabulary.ts): key `reel` is stored Reel, shown "Video". */
const TYPE_LABEL: Record<DType, PostKind | "Post"> = FORMAT_KIND;

const TYPE_ORDER: DType[] = ["reel", "video", "photo", "post"];

/** Whether the brand has paid in and the booking still takes uploads. */
export function uploadsOpen(b: Booking): boolean {
  if (b.status !== "accepted" && b.status !== "in_progress") return false;
  const e = b.escrow;
  if (!e || e.status === "refunded" || e.status === "released") return false;
  return e.can_upload === true || (!!e.funded_at && !e.released_at);
}

/** The first deliverable type that still has items left, in the booking's own order. */
function firstOpenType(b: Booking): PostKind | "Post" {
  const bd = b.deliverables_breakdown ?? {};
  const keys = (Object.keys(bd) as DType[]).filter((k) => TYPE_ORDER.includes(k));
  const open = keys.find((k) => (bd[k]?.count ?? 0) - (bd[k]?.submitted ?? 0) > 0);
  const any = keys.find((k) => (bd[k]?.count ?? 0) > 0);
  return TYPE_LABEL[open ?? any ?? "photo"];
}

function endTime(b: Booking): number {
  const t = b.end_date ? Date.parse(b.end_date) : NaN;
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
}

/**
 * The brand work the launcher offers (S1-b): bookings with items left and uploads open, soonest
 * end date first, at most two. `more` asks for the "See all in Collabs" link.
 */
export function brandWork(bookings: Booking[]): { items: BrandWorkItem[]; more: boolean } {
  const owed = bookings
    .map((b) => ({ b, s: bookingSignals(b) }))
    .filter(({ b, s }) => s.itemsRemaining > 0 && uploadsOpen(b))
    .sort((x, y) => endTime(x.b) - endTime(y.b) || x.b.created_at.localeCompare(y.b.created_at));
  const items = owed.slice(0, BRAND_WORK_MAX).map(({ b, s }) => ({
    booking: b,
    collab: collabContextFor(b),
    type: firstOpenType(b),
    left: s.itemsRemaining,
    count: s.itemsRequired,
  }));
  return { items, more: owed.length > BRAND_WORK_MAX };
}

// ---- Which surfaces show ----

/**
 * The reading or composing state the composer renders for `flow`: the flow itself, the composer
 * under an append or replace picker, or (during the handoff and the exit) the last one shown.
 */
export function composerFlowOf(
  flow: Flow,
  last: ReadingFlow | ComposingFlow | null,
): ReadingFlow | ComposingFlow | null {
  if (flow.s === "reading" || flow.s === "composing") return flow;
  if (flow.s === "picking") return flow.composer ?? null;
  if (flow.s === "handoff") return last;
  return null;
}

// ---- The live moment (S16) ----

/** Which upload event shows what outside home's posting row. */
export type LiveFeedback = "card" | "first" | null;

/**
 * What AppShell shows when a job reports in (S16): a first post ever opens the first-post sheet
 * (S16-c, instead of the Live card); otherwise a live or unsent post shows the Live card unless
 * home's posting row is on screen and turns into JustPosted itself (S16-a).
 */
export function liveFeedback(
  type: "live" | "unsent" | "paused" | "failed",
  job: { wasFirstPost: boolean },
  rowVisible: boolean,
): LiveFeedback {
  if (type === "live" && job.wasFirstPost) return "first";
  if (type !== "live" && type !== "unsent") return null;
  return rowVisible ? null : "card";
}
