import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { inertOthers } from "./layer";
import { useBackLayer } from "./useBackLayer";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Chat's sheets (a row's actions, your story tile's, a failed share's, a message's, Seen by): radius
 * 24 on top, over a scrim, above the dock. A dialog: focus starts on its first control, stays inside,
 * the rest of the page (a viewer under it too) is inert, Escape, the scrim or Android Back closes
 * it, and focus goes back where it was. `ownBack={false}` when the layer under it already handles
 * Back for it (the story viewer closes its own sheets first).
 */
export function BottomSheet({
  label,
  onClose,
  children,
  ownBack = true,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  ownBack?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  useBackLayer(ownBack, onClose);

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const release = inertOthers(layerRef.current);
    ref.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => {
      release();
      if (back?.isConnected) back.focus();
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={layerRef} onKeyDown={onKeyDown}>
      <div aria-hidden onClick={onClose} className="chat-scrim fixed inset-0 z-[80] bg-black/60" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="chat-sheet fixed bottom-0 left-1/2 z-[81] w-full max-w-[480px] -translate-x-1/2 rounded-t-[24px] bg-surface px-5 pb-[calc(20px+env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-1px_0_var(--hairline-strong),0_-20px_60px_-20px_rgb(0_0_0/0.8)]"
      >
        <div aria-hidden className="mx-auto mb-4 h-1 w-9 rounded-full bg-hairline-strong" />
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** One row of a sheet's actions: 52 px, an icon and words; `danger` for Report. */
export function SheetAction({
  icon,
  children,
  onClick,
  danger,
  label,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`-mx-2 flex min-h-[52px] w-[calc(100%+16px)] items-center gap-3.5 rounded-[14px] px-2 text-left text-base font-medium active:bg-surface-elevated ${
        danger ? "text-destructive-strong" : "text-foreground"
      }`}
    >
      <span aria-hidden className={danger ? "text-destructive-strong" : "text-muted-foreground"}>
        {icon}
      </span>
      {children}
    </button>
  );
}
