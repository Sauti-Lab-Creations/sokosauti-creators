// The app's Material 3 modal (create-v3 3.2): the 60% scrim and a surface that enter and leave with
// the Material 3 curves, or a 120 ms fade on the low tier. Moved here from the composer's
// DiscardSheet, which still uses it, so Post options and the Delete sheet share it on every page.
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import {
  EASE_ACCEL,
  EASE_DECEL,
  LOW_TIER_MS,
  trapKeys,
  usePresence,
} from "@/components/create/composerHooks";
import { cn } from "@/lib/utils";

/**
 * The stacking order: the composer's sheets sit over the composer (85/86); the post sheets sit over
 * the post sheet (z-70) and the composer (90/91); a question asked over a post sheet (Edit
 * caption's "Discard your changes?") sits over that (92/93).
 */
const LAYERS = {
  composer: { scrim: "z-[85]", surface: "z-[86]" },
  post: { scrim: "z-[90]", surface: "z-[91]" },
  postOver: { scrim: "z-[92]", surface: "z-[93]" },
} as const;

/**
 * A modal: the scrim and the surface. A tap that starts and ends on the scrim calls `onScrim`, as
 * does Escape; Tab stays inside. Focus goes to `initialFocus` as it opens and back to where it was
 * as it closes.
 */
export function ComposerModal({
  open,
  lowTier,
  enterMs,
  exitMs,
  role,
  labelledBy,
  describedBy,
  initialFocus,
  onScrim,
  className,
  closedClass,
  layer = "composer",
  busy,
  children,
}: {
  open: boolean;
  lowTier: boolean;
  enterMs: number;
  exitMs: number;
  role: "dialog" | "alertdialog";
  labelledBy: string;
  describedBy?: string;
  initialFocus: RefObject<HTMLElement | null>;
  onScrim: () => void;
  className: string;
  /** The surface's look before it enters and after it leaves (besides opacity 0). */
  closedClass: string;
  layer?: keyof typeof LAYERS;
  /** aria-busy on the surface (a sheet still checking what it will say). */
  busy?: boolean;
  children: ReactNode;
}) {
  const { mounted, shown } = usePresence(open, lowTier ? LOW_TIER_MS : exitMs);
  const downOnScrim = useRef(false);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => initialFocus.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(raf);
      prev?.focus?.({ preventScroll: true });
    };
  }, [open, initialFocus]);

  if (!mounted) return null;
  const ms = lowTier ? LOW_TIER_MS : shown ? enterMs : exitMs;
  const ease = lowTier ? "linear" : shown ? EASE_DECEL : EASE_ACCEL;
  const z = LAYERS[layer];
  return (
    <>
      <div
        aria-hidden
        className={cn(
          "fixed inset-0 bg-scrim transition-opacity ease-linear motion-reduce:transition-none",
          z.scrim,
          shown ? "opacity-100" : "opacity-0",
        )}
        style={{ transitionDuration: `${lowTier ? LOW_TIER_MS : 200}ms` }}
        onPointerDown={(e) => {
          downOnScrim.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (open && downOnScrim.current && e.target === e.currentTarget) onScrim();
          downOnScrim.current = false;
        }}
      />
      <div
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-busy={busy || undefined}
        onKeyDown={(e) => trapKeys(e, onScrim)}
        className={cn(
          "fixed motion-reduce:transition-none",
          z.surface,
          lowTier ? "transition-opacity" : "transition-[opacity,transform,translate,scale]",
          className,
          shown ? "opacity-100" : cn("opacity-0", !lowTier && closedClass),
        )}
        style={{ transitionDuration: `${ms}ms`, transitionTimingFunction: ease }}
      >
        {children}
      </div>
    </>
  );
}
