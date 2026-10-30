// Where the composer's menus go (create-v3 1.4 item 4): kept apart from TypeMenu.tsx so that file
// exports components only.

/** Where a menu hangs from: its anchor's box on screen. */
export type MenuAnchor = { left: number; top: number; bottom: number; width: number };

/** The menu keeps this far from every edge of the screen. */
const EDGE = 16;

/**
 * Where a menu of `width` × `height` goes under (or over) its anchor on a vw × vh screen
 * (create-v3 1.4 item 4): left clamped 16 px inside the screen; below the anchor unless it would
 * end within 16 px of the bottom and there is more room above, where it opens upwards; never
 * taller than the room it has (it scrolls inside).
 */
export function menuPlacement(
  anchor: MenuAnchor | null,
  width: number,
  height: number,
  vw: number,
  vh: number,
): { left: number; top: number; maxHeight: number; above: boolean } {
  if (!anchor) return { left: EDGE, top: 64, maxHeight: Math.max(0, vh - 64 - EDGE), above: false };
  const left = Math.max(EDGE, Math.min(anchor.left, vw - width - EDGE));
  const below = anchor.bottom + 4;
  const roomBelow = vh - below - EDGE;
  const roomAbove = anchor.top - 4 - EDGE;
  if (height > roomBelow && roomAbove > roomBelow) {
    const h = Math.min(height, roomAbove);
    return { left, top: anchor.top - 4 - h, maxHeight: roomAbove, above: true };
  }
  return { left, top: below, maxHeight: Math.max(0, roomBelow), above: false };
}
