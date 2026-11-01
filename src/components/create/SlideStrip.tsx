import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { MAX_PHOTOS } from "@/lib/create/inferType";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { t } from "./copy";
import { neighbourShift, reorderTarget, stripThumbHeight } from "./composerLogic";
import { EASE_STANDARD, STATE_LAYER } from "./composerHooks";
import { Skeleton, SlideImage } from "./MediaStage";
import type { Draft, PickedPhoto } from "./types";

/** A press held this long lifts a thumbnail for reordering. */
const LIFT_MS = 300;
/** Moving further than this before the lift makes the press a scroll. */
const SLOP_PX = 8;

type Press = {
  pointerId: number;
  index: number;
  x: number;
  y: number;
  timer: ReturnType<typeof setTimeout> | null;
  lifted: boolean;
  moved: boolean;
};

/**
 * The carousel strip (spec S5 item 5): 64 px wide thumbnails cropped as they will post, at the
 * post's shape (64×80 at 4:5), the selected one outlined inside its edge with a check badge (never
 * clipped, never colour alone), a remove badge on it (two or more photos), and an Add tile while
 * there are fewer than 10. A 300 ms press lifts a thumbnail (`tick`, 1.06×) to drag it into place;
 * its neighbours make room over 200 ms and the drop ticks again. Every thumbnail also has hidden
 * "Move photo earlier/later" buttons for TalkBack.
 */
export function SlideStrip({
  photos,
  draft,
  ratio,
  selected,
  adding,
  lowTier,
  onSelect,
  onRemove,
  onMove,
  onAdd,
}: {
  photos: PickedPhoto[];
  /** The crops and aspect the thumbnails are cut with, and the look they show. */
  draft: Pick<Draft, "aspect" | "crops" | "edit">;
  /** The post's shape R: every thumbnail's box. */
  ratio: number;
  selected: number;
  /** More photos are being read: a skeleton tile stands where Add was. */
  adding: boolean;
  lowTier: boolean;
  onSelect: (index: number) => void;
  onRemove: (index: number) => void;
  onMove: (from: number, to: number) => void;
  /** Opens the photo picker to add more (inside the tap). */
  onAdd: () => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const [drag, setDrag] = useState<{ from: number; dx: number } | null>(null);
  const suppressClick = useRef(false);
  const thumbs = useRef(new Map<string, HTMLElement>());
  const lastLeft = useRef(new Map<string, number>());
  // A drop already shows the new order (the neighbours made room): no glide after it.
  const skipFlip = useRef(false);
  const order = photos.map((p) => p.key).join(",");

  // While a thumbnail is lifted the strip must not scroll: touchmove is cancelled (non-passive).
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => {
      if (press.current?.lifted) e.preventDefault();
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, []);

  // Neighbours glide to their new places after a move or a removal (FLIP, transform only).
  useLayoutEffect(() => {
    const skip = skipFlip.current || lowTier;
    skipFlip.current = false;
    const next = new Map<string, number>();
    for (const [key, el] of thumbs.current) {
      const left = el.offsetLeft;
      next.set(key, left);
      const before = lastLeft.current.get(key);
      if (before === undefined || before === left || skip) continue;
      if (typeof el.animate !== "function") continue;
      el.animate([{ transform: `translateX(${before - left}px)` }, { transform: "none" }], {
        duration: 200,
        easing: EASE_STANDARD,
      });
    }
    lastLeft.current = next;
  }, [order, lowTier]);

  const endPress = () => {
    const p = press.current;
    if (p?.timer) clearTimeout(p.timer);
    press.current = null;
    setDrag(null);
  };

  /** The removed thumbnail shrinks to 0.8 and fades over 160 ms, then the photo goes. */
  const remove = (i: number, key: string) => {
    const el = thumbs.current.get(key);
    if (lowTier || !el || typeof el.animate !== "function") {
      onRemove(i);
      return;
    }
    const anim = el.animate(
      [
        { transform: "none", opacity: 1 },
        { transform: "scale(0.8)", opacity: 0 },
      ],
      { duration: 160, easing: EASE_STANDARD, fill: "forwards" },
    );
    anim.finished.then(
      () => {
        onRemove(i);
        anim.cancel();
      },
      () => onRemove(i),
    );
  };

  const n = photos.length;
  const target = drag ? reorderTarget(drag.from, drag.dx, n) : -1;
  const thumbH = stripThumbHeight(ratio);
  // A wide post's thumbnail can be 34 px tall: its button stays 48 px, the picture centred in it.
  const slotH = Math.max(48, thumbH);
  const inset = (slotH - thumbH) / 2;

  return (
    <div
      ref={stripRef}
      className="scrollbar-hide flex h-[96px] items-center gap-2 overflow-x-auto px-4 py-2"
      onContextMenu={(e) => e.preventDefault()}
    >
      {photos.map((p, i) => {
        const isSel = i === selected;
        const lifted = drag?.from === i;
        const shift = drag && !lifted ? neighbourShift(i, drag.from, target) : 0;
        return (
          <div
            key={p.key}
            ref={(el) => {
              if (el) thumbs.current.set(p.key, el);
              else thumbs.current.delete(p.key);
            }}
            className={cn(
              "relative w-16 shrink-0 select-none [-webkit-touch-callout:none]",
              lifted ? "z-10" : drag && "transition-transform duration-200 ease-standard",
            )}
            style={{
              height: slotH,
              transform: lifted
                ? `translateX(${drag.dx}px) scale(1.06)`
                : shift
                  ? `translateX(${shift}px)`
                  : undefined,
            }}
          >
            <button
              type="button"
              aria-label={t("stage.slide.a11y", { i: i + 1, n })}
              aria-current={isSel ? "true" : undefined}
              onPointerDown={(e) => {
                if (n < 2) return;
                const pointerId = e.pointerId;
                const target = e.currentTarget;
                const timer = setTimeout(() => {
                  const cur = press.current;
                  if (!cur || cur.moved) return;
                  cur.lifted = true;
                  suppressClick.current = true;
                  try {
                    target.setPointerCapture(pointerId);
                  } catch {
                    // The pointer already went.
                  }
                  haptic("tick");
                  setDrag({ from: cur.index, dx: 0 });
                }, LIFT_MS);
                press.current = {
                  pointerId,
                  index: i,
                  x: e.clientX,
                  y: e.clientY,
                  timer,
                  lifted: false,
                  moved: false,
                };
              }}
              onPointerMove={(e) => {
                const cur = press.current;
                if (!cur || cur.pointerId !== e.pointerId) return;
                const dx = e.clientX - cur.x;
                if (!cur.lifted) {
                  if (Math.hypot(dx, e.clientY - cur.y) > SLOP_PX) {
                    cur.moved = true;
                    if (cur.timer) clearTimeout(cur.timer);
                    cur.timer = null;
                  }
                  return;
                }
                setDrag({ from: cur.index, dx });
              }}
              onPointerUp={(e) => {
                const cur = press.current;
                if (!cur || cur.pointerId !== e.pointerId) return;
                if (cur.lifted) {
                  const to = reorderTarget(cur.index, e.clientX - cur.x, n);
                  haptic("tick");
                  endPress();
                  if (to !== cur.index) {
                    skipFlip.current = true;
                    onMove(cur.index, to);
                  }
                  return;
                }
                endPress();
              }}
              onPointerCancel={endPress}
              onClick={() => {
                if (suppressClick.current) {
                  suppressClick.current = false;
                  return;
                }
                onSelect(i);
              }}
              className={cn("relative block h-full w-16 rounded-md", FOCUS)}
            >
              <span
                className={cn(
                  "absolute inset-x-0 block overflow-hidden rounded-md bg-surface",
                  STATE_LAYER,
                  lifted && "shadow-card",
                )}
                style={{ top: inset, height: thumbH }}
              >
                <SlideImage
                  photo={p}
                  draft={draft}
                  ratio={ratio}
                  compact
                  className="pointer-events-none"
                />
                {isSel && (
                  <>
                    {/* Inside the edge, so the strip's scroller never clips it. */}
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-0 rounded-md outline outline-2 -outline-offset-2 outline-foreground"
                    />
                    <span
                      aria-hidden
                      className="pointer-events-none absolute bottom-1 right-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-white text-black shadow-card"
                    >
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                  </>
                )}
              </span>
            </button>
            {isSel && n > 1 && !drag && (
              <button
                type="button"
                aria-label={t("strip.remove.a11y", { i: i + 1 })}
                onClick={() => remove(i, p.key)}
                className={cn(
                  "absolute -right-3 grid h-11 w-11 place-items-center rounded-full",
                  FOCUS,
                )}
                style={{ top: inset - 12 }}
              >
                <span className="grid h-5 w-5 place-items-center rounded-full bg-foreground text-background shadow-card">
                  <X className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
                </span>
              </button>
            )}
            {n > 1 && (
              <>
                {i > 0 && (
                  <button
                    type="button"
                    onClick={() => onMove(i, i - 1)}
                    className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:inset-x-0 focus-visible:top-0 focus-visible:z-20 focus-visible:rounded-md focus-visible:bg-background focus-visible:p-1 focus-visible:text-xs focus-visible:text-foreground"
                  >
                    {t("strip.moveEarlier", { i: i + 1 })}
                  </button>
                )}
                {i < n - 1 && (
                  <button
                    type="button"
                    onClick={() => onMove(i, i + 1)}
                    className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:inset-x-0 focus-visible:bottom-0 focus-visible:z-20 focus-visible:rounded-md focus-visible:bg-background focus-visible:p-1 focus-visible:text-xs focus-visible:text-foreground"
                  >
                    {t("strip.moveLater", { i: i + 1 })}
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
      {adding ? (
        <Skeleton
          lowTier={lowTier}
          className="w-16 shrink-0 rounded-md"
          style={{ height: slotH }}
        />
      ) : (
        n < MAX_PHOTOS && (
          <button
            type="button"
            aria-label={t("strip.add.a11y")}
            onClick={onAdd}
            style={{ height: slotH }}
            className={cn(
              "relative grid w-16 shrink-0 place-items-center rounded-md bg-surface-elevated text-foreground transition active:scale-[0.98] motion-reduce:transition-none",
              FOCUS,
              STATE_LAYER,
            )}
          >
            <Plus className="h-[22px] w-[22px]" aria-hidden />
          </button>
        )
      )}
    </div>
  );
}
