import { useRef } from "react";

/**
 * A long press (500 ms, a finger that stays within 10 px), a right click or the context-menu key
 * (creators-social SPEC §5.2, §5.4, §6.3). No swipe-to-reveal: it fights vertical scroll and
 * Android's edge Back gesture. The click that ends a long press is swallowed, so the row's link
 * doesn't open as well; a click after a keyboard context menu is not.
 */
export function useLongPress(onLong: () => void, ms = 500) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const origin = useRef<{ x: number; y: number } | null>(null);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      fired.current = false;
      origin.current = { x: e.clientX, y: e.clientY };
      clear();
      timer.current = setTimeout(() => {
        timer.current = null;
        fired.current = true;
        onLong();
      }, ms);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const o = origin.current;
      if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) clear();
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      const pressing = timer.current !== null;
      clear();
      if (!fired.current) onLong();
      // A press (touch or mouse) ends in a click to swallow; a keyboard menu key doesn't.
      fired.current = pressing || fired.current;
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
