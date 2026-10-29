import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { STATE_LAYER } from "./composerHooks";

/** One message; a new `id` replaces the one showing. */
export type Snack = {
  id: number;
  text: string;
  /** A text button, such as "Undo". The snackbar then stays 6 s instead of 4 s. */
  action?: { label: string; run: () => void };
};

/** How long a snackbar stays, without and with an action (spec S17). */
export const SNACK_MS = 4000;
export const SNACK_ACTION_MS = 6000;
/** A sideways swipe past this many px dismisses it. */
const SWIPE_PX = 64;

/**
 * The Material 3 snackbar (spec S17): #2D2824, radius 12, at least 48 tall, white 14/20 text and a
 * primary action with a 44 px hit area. It rises 16 px and fades in over 200 ms, stays 4 s (6 s
 * with an action), and a sideways swipe dismisses it. One at a time: a new one replaces the old.
 * Placed by `bottom` (inside the composer, 8 above the action bar). `onDone(id, acted)` reports its
 * end. The status region stays mounted, so TalkBack reads each new message.
 */
export function Snackbar({
  snack,
  bottom,
  lowTier,
  onDone,
}: {
  snack: Snack | null;
  bottom: string;
  lowTier: boolean;
  onDone: (id: number, acted: boolean) => void;
}) {
  const [shown, setShown] = useState(false);
  const [dx, setDx] = useState(0);
  const drag = useRef<{ x: number; id: number } | null>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    setDx(0);
    setShown(false);
    if (!snack) return;
    const raf = requestAnimationFrame(() => setShown(true));
    const timer = setTimeout(
      () => onDoneRef.current(snack.id, false),
      snack.action ? SNACK_ACTION_MS : SNACK_MS,
    );
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [snack]);

  const motion = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-[opacity,transform,translate,scale] duration-200 ease-standard";
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 z-[75] mx-auto max-w-[448px]"
      style={{ bottom }}
    >
      {snack && (
        <div
          key={snack.id}
          className={cn(
            "pointer-events-auto flex min-h-12 touch-pan-y items-center justify-between gap-3 rounded-sm bg-border pl-4 pr-1 text-sm text-white shadow-card motion-reduce:transition-none",
            motion,
            shown ? "opacity-100" : "opacity-0",
          )}
          style={{
            transform: lowTier ? undefined : `translate(${dx}px, ${shown ? 0 : 16}px)`,
          }}
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, id: snack.id };
          }}
          onPointerMove={(e) => {
            if (drag.current?.id === snack.id) setDx(e.clientX - drag.current.x);
          }}
          onPointerUp={() => {
            const d = drag.current;
            drag.current = null;
            if (d?.id !== snack.id) return;
            if (Math.abs(dx) > SWIPE_PX) onDone(snack.id, false);
            else setDx(0);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setDx(0);
          }}
        >
          <p className="min-w-0 flex-1 py-3 leading-5">{snack.text}</p>
          {snack.action && (
            <button
              type="button"
              onClick={() => {
                snack.action?.run();
                onDone(snack.id, true);
              }}
              className={cn(
                "relative inline-flex min-h-11 shrink-0 items-center rounded-sm px-3 text-sm font-semibold text-primary",
                FOCUS,
                STATE_LAYER,
              )}
            >
              {snack.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
