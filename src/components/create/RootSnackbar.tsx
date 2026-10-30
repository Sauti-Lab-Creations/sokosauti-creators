// The root snackbar (spec S17), mounted once by AppShell for messages outside the composer (the
// composer shows its own, Snackbar.tsx). It sits 8 px above the floating pill or the dock, or above
// the composer's action bar if one is shown while the composer is open. It enters from 16 px below
// with a fade, stays 4 s (6 s with an action), and a sideways swipe dismisses it. Text and actions
// come from `showSnack` (snackStore.ts).
import { useRef, type CSSProperties, type PointerEvent } from "react";
import { FOCUS } from "@/components/collab/ui";
import { usePostingRowVisible } from "@/lib/upload/rowVisible";
import { useUploads } from "@/lib/upload/manager";
import { cn } from "@/lib/utils";
import { surfaces } from "./createMachine";
import { useCreate } from "./createStore";
import { dismissSnack, runSnackAction, useSnack, type Snack } from "./snackStore";
import { usePresence } from "./shellUi";

/** A sideways swipe further than this dismisses the snackbar. */
const SWIPE_PX = 64;

export function RootSnackbar({ lowTier }: { lowTier: boolean }) {
  const snack = useSnack();
  const last = useRef<Snack | null>(null);
  if (snack) last.current = snack;
  const shown = snack ?? last.current;
  const { mounted, open } = usePresence(!!snack, lowTier ? 120 : 200);

  const composer = surfaces(useCreate()).composer;
  const jobs = useUploads();
  const rowVisible = usePostingRowVisible();
  const pill = !composer && jobs.length > 0 && !rowVisible;
  // The action bar writes --create-bar-h when it knows its height (it grows with the data line).
  const bottom = composer
    ? "calc(var(--create-bar-h, 81px) + var(--kb, 0px) + 8px)"
    : pill
      ? "calc(var(--dock-h, 0px) + 76px)"
      : "calc(var(--dock-h, 0px) + 8px)";

  const swipe = useRef<{ id: number; x0: number } | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    swipe.current = { id: e.pointerId, x0: e.clientX };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    if (!s || s.id !== e.pointerId || !el.current) return;
    el.current.style.translate = `${e.clientX - s.x0}px 0`;
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || s.id !== e.pointerId || !el.current) return;
    if (Math.abs(e.clientX - s.x0) > SWIPE_PX && shown) dismissSnack(shown.id);
    else el.current.style.translate = "";
  };

  // The words are announced from a live region that is always mounted, so TalkBack hears every
  // snackbar, including one that replaces another.
  const status = (
    <div role="status" aria-live="polite" className="sr-only">
      {snack?.text ?? ""}
    </div>
  );
  if (!mounted || !shown) return status;

  const style: CSSProperties = lowTier
    ? { bottom, opacity: open ? 1 : 0, transition: "opacity 120ms linear" }
    : {
        bottom,
        opacity: open ? 1 : 0,
        transform: open ? "none" : "translateY(16px)",
        transition: "transform 200ms var(--ease-standard), opacity 200ms var(--ease-standard)",
      };

  return (
    <>
      {status}
      <div
        key={shown.id}
        ref={el}
        className="fixed inset-x-4 z-[75] mx-auto flex min-h-12 max-w-[448px] touch-pan-y items-center justify-between gap-3 rounded-sm bg-border px-4 text-[14px] leading-5 text-white"
        style={style}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <span aria-hidden="true" className="min-w-0 py-3">
          {shown.text}
        </span>
        {shown.action ? (
          <button
            type="button"
            onClick={() => runSnackAction(shown.id)}
            className={cn(
              FOCUS,
              "-mr-2 inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-[14px] font-semibold leading-5 text-primary",
            )}
          >
            {shown.action.label}
          </button>
        ) : null}
      </div>
    </>
  );
}
