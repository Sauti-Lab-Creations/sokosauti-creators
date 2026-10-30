import { useEffect, useRef } from "react";

const MARK = "__collabSheet";

/**
 * Android Back (and the iOS back swipe) closes an open sheet instead of
 * leaving the page, so a half-filled M-Pesa form is not lost.
 *
 * While `open` is true the page holds one extra history entry with the same
 * URL and router state. Back pops it and calls `close`. Closing the sheet any
 * other way takes the entry back off. The entry is pushed with
 * `History.prototype.pushState`, which the router's patched `pushState` does
 * not observe. The router does see the pop, but as a "GO 0" to the same URL,
 * index and key, so its location stays put (checked against @tanstack/history
 * in Chromium).
 *
 * A sheet that stays open after Back (it waits for an answer) has lost its entry: changing
 * `entry` while it is open pushes a new one, so the next Back closes it and not the page.
 */
export function useBackToClose(open: boolean, close: () => void, entry = 0) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const h = window.history;
    const token = Math.random().toString(36).slice(2);
    const base = h.state && typeof h.state === "object" ? (h.state as object) : {};
    History.prototype.pushState.call(h, { ...base, [MARK]: token }, "");

    let popped = false;
    const onPop = (e: PopStateEvent) => {
      popped = true;
      e.stopImmediatePropagation();
      window.removeEventListener("popstate", onPop, true);
      closeRef.current();
    };
    window.addEventListener("popstate", onPop, true);

    return () => {
      window.removeEventListener("popstate", onPop, true);
      if (popped) return;
      // Closed with X, Escape or an action while still on this page: remove our entry quietly.
      const state = h.state as Record<string, unknown> | null;
      if (state?.[MARK] !== token) return;
      const swallow = (e: PopStateEvent) => {
        e.stopImmediatePropagation();
        window.removeEventListener("popstate", swallow, true);
      };
      window.addEventListener("popstate", swallow, true);
      h.back();
    };
  }, [open, entry]);
}
