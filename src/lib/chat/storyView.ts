// The story viewer's rules that aren't layout (creators-social SPEC §8.2, §8.3, §8.5); where a
// story sits is `storyPlace` in src/lib/media/frames.ts. Pure, tested in tests/chat/storyView.test.ts.

/** A photo plays this long; a video its own length. */
export const PHOTO_MS = 6000;
/** A press held this long pauses and hides every control (release resumes, never navigates). */
export const HOLD_MS = 200;
/** The left share of the column that goes back; the rest goes on. */
export const PREV_ZONE = 0.3;
/** A press that moves no further than this is still a tap. */
export const TAP_SLOP = 16;
/** A swipe to the next or previous person: further than this, mostly sideways. */
export const SWIPE_X = 50;
/** A swipe down that closes, or up (your own story) that opens Seen by: further than this. */
export const SWIPE_Y = 90;
/** The spinner shows only after this long waiting for a story's media. */
export const SPINNER_AFTER_MS = 600;
/** "This story is no longer available." shows this long, then the next story. */
export const GONE_MS = 1500;
/** The sound choice holds for the session (sessionStorage). */
export const MUTED_KEY = "stories.muted";

export type Gesture = "tap" | "close" | "viewers" | "next-person" | "prev-person" | "none";

/**
 * What a press that started on the story (never on a control) did, from how far it moved before it
 * was released. A press held still never navigates; one that rests and then swipes is a swipe (people
 * touch, pause, then swipe). A swipe up opens Seen by on your own story only.
 */
export function gestureOf({
  dx,
  dy,
  held,
  own,
}: {
  dx: number;
  dy: number;
  held: boolean;
  own: boolean;
}): Gesture {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ay > SWIPE_Y && ay > ax) return dy > 0 ? "close" : own ? "viewers" : "none";
  if (ax > SWIPE_X && ax > ay) return dx < 0 ? "next-person" : "prev-person";
  if (held) return "none";
  return Math.hypot(dx, dy) <= TAP_SLOP ? "tap" : "none";
}

/** Which way a tap `x` px into a column `width` wide goes: the left 30 % back, the rest on. */
export const tapDir = (x: number, width: number): 1 | -1 => (x < width * PREV_ZONE ? -1 : 1);

/**
 * About how many lines a caption takes in a column `W` wide (15 px Inter, 12 px insets, at most
 * the 3 it shows), for `storyPlace`.
 */
export function captionLines(caption: string | null | undefined, W: number): number {
  const text = caption?.trim();
  if (!text) return 0;
  return Math.min(3, Math.max(1, Math.ceil((text.length * 7.6) / Math.max(1, W - 36))));
}

/** How far a story has played, 0 to 1: a photo by its clock, a video by its own time. */
export function playedShare(
  elapsedMs: number,
  video?: { currentTime: number; duration: number } | null,
): number {
  if (video) {
    const { currentTime, duration } = video;
    return duration > 0 && Number.isFinite(duration) ? Math.min(1, currentTime / duration) : 0;
  }
  return Math.min(1, Math.max(0, elapsedMs / PHOTO_MS));
}

/** Whether a story's 24 hours are over. */
export const expired = (expiresAt: string | null | undefined, now = Date.now()) =>
  !!expiresAt && Date.parse(expiresAt) <= now;

/** The session's sound choice: muted only when the viewer chose it this session. */
export function readMuted(): boolean {
  try {
    return sessionStorage.getItem(MUTED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveMuted(muted: boolean) {
  try {
    sessionStorage.setItem(MUTED_KEY, muted ? "1" : "0");
  } catch {
    /* private mode: the choice lasts while the viewer is open */
  }
}
