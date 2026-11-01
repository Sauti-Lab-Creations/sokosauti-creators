// Create-flow funnel events (spec 7.4), and the post menu's (create-v3 10). P1 keeps them on the
// phone only (owner decision O6): the last 200 events in this tab's sessionStorage, for QA, and a
// console.debug line in development. Nothing leaves the device.

/** sessionStorage key of the event log. */
export const TRACK_KEY = "sokosauti.create.events";
/** How many events the log keeps. */
export const TRACK_LIMIT = 200;

/** Every event and its properties. */
export type TrackEvents = {
  launcher_opened: { source: "fab" | "hold" | "collab" | "recovery" };
  intent_chosen: { intent: string };
  picker_cancelled: { intent: string };
  media_picked: { kind: string; count: number; bytes: number };
  rejected: { reason: string };
  type_overridden: { from: string; to: string };
  discarded: Record<string, never>;
  post_tapped: { kind: string; collab: boolean };
  job_failed: { code: string; network: string };
  post_live: { kind: string; ms_since_tap: number; network: string };
  first_post_share: Record<string, never>;
  /** A stage preview was made (create-v3 2.6): in the worker, or on the main thread. */
  preview_made: { path: string };
  /** A preview came out black where it was first made (it is then made again in software). */
  preview_black: { path: string };
  /** Post options opened (create-v3 3.2): home, sheet, videos, grid or profile. */
  post_menu_open: { surface: string };
  /** The Delete sheet opened, with the case it showed first. */
  delete_open: { case: string };
  /** A delete went through: the case shown, what the server answered, and how long it took. */
  delete_done: { case: string; outcome: string; ms: number };
  /** A delete failed: offline, account_suspended, not_authorized or failed. */
  delete_fail: { code: string };
  /** Share or Copy link from Post options. */
  share: { surface: string };
  /** Edit caption saved (create-v3 3.7). */
  caption_edit: Record<string, never>;
  /** Edit caption refused: offline, links, account_suspended, not_authorized, booked_post_locked or failed. */
  caption_edit_fail: { code: string };
  /** The Edit layer opened (create-v3 5.3) on a tab. */
  edit_open: { tab: string; kind: string };
  /** A look chosen, or its strength let go of. */
  look_set: { look: string; strength: number };
  /** A Light slider let go of. */
  light_set: { tool: string };
  /** Crop › Rotate. */
  rotate: Record<string, never>;
  /** A post's edits baked into its files: how long, and how (ctx, cpu, a rotation only, or copy). */
  bake_done: { kind: string; ms: number; path: string };
  /** The copy path failed (create-v3 5.11): edit_failed or edit_space. */
  bake_fail: { code: string };
  /** A trim committed (create-v3 5.7): seconds kept before and after, and whether the kind moved. */
  trim_set: { before_s: number; after_s: number; kind_change: boolean };
  /** Sound turned off. */
  mute_on: Record<string, never>;
  /** "Trim to 1:30" (from a note, the type menu or the booking's card). */
  trim_to_reel: { from: string };
  /** What the video support check found (create-v3 5.7): ok, noStorage, lowSpace or unsupported. */
  video_edit_support: { result: string };
};

export type TrackEvent = keyof TrackEvents;

/** One logged event. */
export type Tracked = { event: TrackEvent; at: number; props: Record<string, unknown> };

/** The logged events, oldest first (empty when storage is blocked). */
export function readTracked(): Tracked[] {
  try {
    const raw = sessionStorage.getItem(TRACK_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? (list as Tracked[]) : [];
  } catch {
    return [];
  }
}

/** Records a funnel event. Never throws, never blocks. */
export function track<E extends TrackEvent>(event: E, props?: TrackEvents[E]): void {
  const entry: Tracked = { event, at: Date.now(), props: { ...(props ?? {}) } };
  try {
    if (import.meta.env?.DEV) console.debug("[track]", event, entry.props);
  } catch {
    // No import.meta.env outside Vite (tests): nothing to log.
  }
  try {
    const list = [...readTracked(), entry].slice(-TRACK_LIMIT);
    sessionStorage.setItem(TRACK_KEY, JSON.stringify(list));
  } catch {
    // Storage blocked or full: the event is dropped.
  }
}
