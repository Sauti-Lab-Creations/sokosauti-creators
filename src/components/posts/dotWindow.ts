// Which of a carousel's dots Home's action row shows (home-fit): at most ACTION_ROW_DOTS, so they
// fit between Share and Save at 360 px with any counts beside them. Kept out of
// CarouselIndicator.tsx so that file exports only components (fast refresh).

/** At most this many dots in Home's action row (56 px), so they fit beside the actions at 360 px. */
export const ACTION_ROW_DOTS = 5;

/**
 * The dots shown for photo `index` of `count`, at most `max`: all of them when they fit, else a
 * window that follows the photo (centred on it, held at either end), as Instagram's does.
 * `end` is exclusive.
 */
export function dotWindow(
  index: number,
  count: number,
  max: number,
): { start: number; end: number } {
  if (count <= max) return { start: 0, end: count };
  const start = Math.min(Math.max(0, index - Math.floor(max / 2)), count - max);
  return { start, end: start + max };
}
