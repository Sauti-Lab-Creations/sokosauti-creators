// A long press that opens a sheet under the finger (the profile tile's Post options, create-v3
// 3.1): the finger's release must not land anywhere. With a mouse its click goes to whatever holds
// both the tile and the sheet; with touch it can press the sheet's row under the finger, or move
// focus out of the sheet. A flag on the tile can't do it (the click never reaches the tile, so the
// flag stayed set and swallowed the next real tap); this drops that one release, wherever it lands.

/** The release's click comes within this long of the finger lifting, or not at all. */
export const RELEASE_CLICK_MS = 400;

/**
 * Drops the click a held pointer's release makes, from `target` (the window) in the capture
 * phase, and for touch the release's mouse events and click (its touchend is cancelled). It ends
 * RELEASE_CLICK_MS after that pointer lifts, at the next press, or when the returned function is
 * called; a key press or TalkBack's double-tap after it goes through as usual.
 */
export function swallowRelease(target: EventTarget, pointerId: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onClick = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    done();
  };
  const onTouchEnd = (e: Event) => {
    if (e.cancelable) e.preventDefault();
  };
  const onUp = (e: Event) => {
    if ((e as Event & { pointerId?: number }).pointerId !== pointerId) return;
    clearTimeout(timer);
    timer = setTimeout(done, RELEASE_CLICK_MS);
  };
  const capture = { capture: true } as const;
  function done() {
    clearTimeout(timer);
    target.removeEventListener("click", onClick, capture);
    target.removeEventListener("touchend", onTouchEnd, capture);
    target.removeEventListener("pointerup", onUp, capture);
    target.removeEventListener("pointercancel", onUp, capture);
    target.removeEventListener("pointerdown", done, capture);
  }
  target.addEventListener("click", onClick, capture);
  target.addEventListener("touchend", onTouchEnd, { capture: true, passive: false });
  target.addEventListener("pointerup", onUp, capture);
  target.addEventListener("pointercancel", onUp, capture);
  target.addEventListener("pointerdown", done, capture);
  return done;
}
