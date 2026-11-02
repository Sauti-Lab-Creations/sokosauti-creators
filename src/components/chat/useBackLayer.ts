import { useEffect, useRef } from "react";

const MARK = "__chatLayer";
/** A layer's history entry being taken back off (its quiet `back()`), or nothing. */
let settling: Promise<void> = Promise.resolve();

/**
 * Android Back (and the browser's) closes Chat's top layer (the story viewer, Add to your story,
 * a sheet) instead of leaving the page. `useBackToClose`'s way (components/collab), for the layers
 * of Chat, which often hand over to each other in one tap ("View your story" closes the tile's sheet
 * and opens the viewer): a layer's entry is pushed only once the entry of the layer that just
 * closed has been taken back off, so the two never cross and one Back always closes the top layer.
 *
 * While `open`, the page holds one extra history entry with the same URL and router state; Back
 * pops it and calls `close`. Closing any other way takes the entry back off quietly. A layer that
 * stays open after Back (it closed one of its own sheets, or asks first) changes `entry` to get a
 * new one.
 */
export function useBackLayer(open: boolean, close: () => void, entry = 0) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const h = window.history;
    const token = Math.random().toString(36).slice(2);
    let alive = true;
    let pushed = false;
    let popped = false;

    const onPop = (e: PopStateEvent) => {
      popped = true;
      e.stopImmediatePropagation();
      window.removeEventListener("popstate", onPop, true);
      closeRef.current();
    };
    void settling.then(() => {
      if (!alive) return;
      const base = h.state && typeof h.state === "object" ? (h.state as object) : {};
      // The router's patched pushState doesn't see this entry; its pop reads as "GO 0".
      History.prototype.pushState.call(h, { ...base, [MARK]: token }, "");
      pushed = true;
      window.addEventListener("popstate", onPop, true);
    });

    return () => {
      alive = false;
      window.removeEventListener("popstate", onPop, true);
      if (popped || !pushed) return;
      if ((h.state as Record<string, unknown> | null)?.[MARK] !== token) return;
      // Closed with ×, Escape or an action: remove the entry, and let the next layer wait for it.
      settling = new Promise<void>((resolve) => {
        const done = () => {
          window.removeEventListener("popstate", swallow, true);
          clearTimeout(timer);
          resolve();
        };
        const swallow = (e: PopStateEvent) => {
          e.stopImmediatePropagation();
          done();
        };
        const timer = setTimeout(done, 600);
        window.addEventListener("popstate", swallow, true);
        h.back();
      });
    };
  }, [open, entry]);
}
