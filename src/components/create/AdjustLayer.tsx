import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import { cn } from "@/lib/utils";
import { FOCUS, SEGMENT_ON } from "@/components/collab/ui";
import { t } from "./copy";
import {
  NUDGE,
  ZOOM_STEP,
  aspectName,
  cropZoom,
  fitWindow,
  panCrop,
  photoCrop,
  savedCrop,
  slideRatio,
  zoomCrop,
} from "./composerLogic";
import { FEED_FRAMES } from "./flags";
import { LOW_TIER_MS, STATE_LAYER, usePresence } from "./composerHooks";
import type { DraftPatch } from "./createMachine";
import { M3Menu, type MenuAnchor } from "./TypeMenu";
import type { Aspect, CropRect, Draft, PickedPhoto } from "./types";

const ASPECTS: Aspect[] = ["4:5", "1:1", "original"];

/** A row's subtitle; in a carousel, Original names photo 1's shape ("3:2"), used for every photo. */
function aspectSub(a: Aspect, carouselRatio: string | null): string {
  if (a === "4:5") return t("aspect.45.sub");
  if (a === "1:1") return t("aspect.11.sub");
  return carouselRatio
    ? t("aspect.orig.subCarousel", { ratio: carouselRatio })
    : t("aspect.orig.sub");
}

/**
 * The aspect menu (spec S7), from the stage's aspect chip: 4:5, 1:1 or Original for every slide.
 * A choice refits each crop around its centre (create-v3 1.4 item 3; it used to reset them) and
 * ticks.
 */
export function AspectMenu({
  open,
  aspect,
  anchor,
  lowTier,
  carouselRatio = null,
  onPick,
  onClose,
}: {
  open: boolean;
  aspect: Aspect;
  anchor: MenuAnchor | null;
  lowTier: boolean;
  /** In a carousel: photo 1's own shape at Original ("3:2"), else null. */
  carouselRatio?: string | null;
  onPick: (aspect: Aspect) => void;
  onClose: () => void;
}) {
  return (
    <M3Menu
      open={open}
      label={t("aspect.menu.a11y")}
      anchor={anchor}
      width={240}
      lowTier={lowTier}
      onClose={onClose}
      items={ASPECTS.map((a) => ({
        key: a,
        title: aspectName(a),
        sub: aspectSub(a, carouselRatio),
        checked: a === aspect,
        onSelect: () => {
          haptic("tick");
          onPick(a);
        },
      }))}
    />
  );
}

type Gesture = {
  pointers: Map<number, { x: number; y: number }>;
  start: CropRect;
  /** Pan: where the single pointer started. Pinch: the first distance and midpoint. */
  x: number;
  y: number;
  dist: number;
  zoom: number;
  moved: boolean;
};

/**
 * Adjust (spec S7): a full-screen layer on black where the creator frames each photo. The window
 * keeps the chosen aspect, as large as fits with a 24 px inset; outside it is dimmed. Drag pans,
 * pinch zooms 1× to 3× around the fingers, double-tap toggles 1× and 2×, and a thirds grid shows
 * while moving. Hidden buttons do the same for TalkBack. The crop is kept in source pixels and
 * baked in by the photo worker at Post. Back and Done keep the changes.
 */
export function AdjustLayer({
  open,
  draft,
  startSlide,
  lowTier,
  onEdit,
  onClose,
}: {
  open: boolean;
  draft: Draft;
  startSlide: number;
  lowTier: boolean;
  onEdit: (patch: DraftPatch) => void;
  onClose: () => void;
}) {
  const { mounted, shown } = usePresence(open, lowTier ? LOW_TIER_MS : 200);
  if (!mounted) return null;
  return (
    <AdjustScreen
      shown={shown}
      draft={draft}
      startSlide={startSlide}
      lowTier={lowTier}
      onEdit={onEdit}
      onClose={onClose}
    />
  );
}

function AdjustScreen({
  shown,
  draft,
  startSlide,
  lowTier,
  onEdit,
  onClose,
}: {
  shown: boolean;
  draft: Draft;
  startSlide: number;
  lowTier: boolean;
  onEdit: (patch: DraftPatch) => void;
  onClose: () => void;
}) {
  const photos = draft.media.filter((m): m is PickedPhoto => m.type === "photo");
  const firstOk = (from: number) => {
    const order = [...photos.keys()].map((i) => (from + i) % photos.length);
    return order.find((i) => !photos[i]?.gif) ?? 0;
  };
  const [index, setIndex] = useState(() => firstOk(Math.max(0, startSlide)));
  const photo = photos[Math.min(index, photos.length - 1)];
  const titleRef = useRef<HTMLHeadingElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState({ w: 0, h: 0 });
  const [live, setLive] = useState<CropRect | null>(null);
  const [moving, setMoving] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ at: number; x: number; y: number } | null>(null);

  useEffect(() => pushThemeColor(THEME_COLORS.media), []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    titleRef.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => setCanvas({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!photo) return null;
  const W = photo.width;
  const H = photo.height;
  // The window is R for every photo (create-v3 1.4 item 3): what is framed here is what posts.
  const ratio = slideRatio(draft, photo);
  const crop = live ?? photoCrop(photo, ratio, draft.crops);
  const win = fitWindow(canvas.w, canvas.h, ratio);
  const winLeft = (canvas.w - win.w) / 2;
  const winTop = (canvas.h - win.h) / 2;
  const scale = crop.w > 0 ? win.w / crop.w : 1;

  const commit = (c: CropRect) => {
    onEdit({ crops: { ...draft.crops, [photo.key]: savedCrop(c, W, H) } });
  };

  const pointerOf = (e: ReactPointerEvent) => {
    const r = canvasRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const focusAt = (p: { x: number; y: number }) => ({
    x: Math.max(0, Math.min(1, (p.x - winLeft) / Math.max(1, win.w))),
    y: Math.max(0, Math.min(1, (p.y - winTop) / Math.max(1, win.h))),
  });
  const restart = (g: Gesture, from: CropRect) => {
    const pts = [...g.pointers.values()];
    g.start = from;
    g.zoom = cropZoom(from, W, H, ratio);
    if (pts.length >= 2) {
      g.x = (pts[0].x + pts[1].x) / 2;
      g.y = (pts[0].y + pts[1].y) / 2;
      g.dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
    } else if (pts.length === 1) {
      g.x = pts[0].x;
      g.y = pts[0].y;
    }
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const g = gesture.current ?? {
      pointers: new Map(),
      start: crop,
      x: 0,
      y: 0,
      dist: 1,
      zoom: 1,
      moved: false,
    };
    g.pointers.set(e.pointerId, pointerOf(e));
    restart(g, live ?? crop);
    gesture.current = g;
    setMoving(true);
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || !g.pointers.has(e.pointerId)) return;
    g.pointers.set(e.pointerId, pointerOf(e));
    const pts = [...g.pointers.values()];
    if (pts.length >= 2) {
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const zoomed = zoomCrop(
        g.start,
        W,
        H,
        ratio,
        g.zoom * (dist / g.dist),
        focusAt({ x: g.x, y: g.y }),
      );
      const s = win.w / zoomed.w;
      setLive(panCrop(zoomed, W, H, -(mid.x - g.x) / s, -(mid.y - g.y) / s));
      g.moved = true;
      return;
    }
    const p = pts[0];
    const dx = p.x - g.x;
    const dy = p.y - g.y;
    if (Math.hypot(dx, dy) > 4) g.moved = true;
    const s = win.w / g.start.w;
    setLive(panCrop(g.start, W, H, -dx / s, -dy / s));
  };

  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    const p = g.pointers.get(e.pointerId) ?? pointerOf(e);
    g.pointers.delete(e.pointerId);
    const now = live ?? crop;
    if (g.pointers.size > 0) {
      restart(g, now);
      return;
    }
    gesture.current = null;
    setMoving(false);
    if (!g.moved) {
      // A double-tap toggles 1× and 2× around the tap.
      const at = performance.now();
      const prev = lastTap.current;
      if (prev && at - prev.at < 300 && Math.hypot(prev.x - p.x, prev.y - p.y) < 24) {
        lastTap.current = null;
        const z = cropZoom(now, W, H, ratio) < 1.5 ? 2 : 1;
        const next = zoomCrop(now, W, H, ratio, z, focusAt(p));
        setLive(null);
        commit(next);
        return;
      }
      lastTap.current = { at, x: p.x, y: p.y };
    }
    setLive(null);
    if (g.moved) commit(now);
  };

  const nudge = (dx: number, dy: number) => commit(panCrop(crop, W, H, dx * crop.w, dy * crop.h));
  const zoomBy = (step: number) =>
    commit(zoomCrop(crop, W, H, ratio, cropZoom(crop, W, H, ratio) + step));

  const fade = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-opacity duration-200 ease-standard";
  const imgW = W * scale;
  const imgH = H * scale;
  const imgX = winLeft - crop.x * scale;
  const imgY = winTop - crop.y * scale;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="composer-adjust-title"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
      className={cn(
        "fixed inset-0 z-[80] mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-black motion-reduce:transition-none",
        fade,
        shown ? "opacity-100" : "opacity-0",
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-1">
        <button
          type="button"
          aria-label={t("composer.back.a11y")}
          onClick={onClose}
          className={cn(
            "relative grid h-12 w-12 place-items-center rounded-full",
            FOCUS,
            STATE_LAYER,
          )}
        >
          <ArrowLeft className="h-6 w-6" aria-hidden />
        </button>
        <h2
          ref={titleRef}
          id="composer-adjust-title"
          tabIndex={-1}
          className="font-display text-lg font-bold leading-6 outline-none"
        >
          {t("adjust.title")}
        </h2>
      </div>

      <div
        ref={canvasRef}
        // Focusable, so a touch keeps focus (and Escape) inside the layer.
        tabIndex={-1}
        className="relative min-h-0 flex-1 touch-none select-none overflow-hidden outline-none"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {photo.previewUrl && canvas.w > 0 && (
          <img
            src={photo.previewUrl}
            alt=""
            draggable={false}
            className="pointer-events-none absolute left-0 top-0 max-w-none origin-top-left"
            style={{
              width: imgW,
              height: imgH,
              transform: `translate(${imgX}px, ${imgY}px)`,
            }}
          />
        )}
        {canvas.w > 0 && (
          <div
            aria-hidden
            className="pointer-events-none absolute"
            style={{
              left: winLeft,
              top: winTop,
              width: win.w,
              height: win.h,
              // One shadow list: the 1 px white/80 frame, then the dimmed outside. A Tailwind ring
              // is a box-shadow too, so an inline shadow would replace it.
              boxShadow: "0 0 0 1px rgb(255 255 255 / 0.8), 0 0 0 9999px var(--dim-outside)",
            }}
          >
            <div
              className={cn(
                "absolute inset-0 transition-opacity duration-200",
                moving ? "opacity-100" : "opacity-0 delay-200",
              )}
            >
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/35" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/35" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/35" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/35" />
            </div>
          </div>
        )}
        <div role="group" aria-label={t("adjust.controls.a11y")}>
          {(
            [
              ["adjust.up", () => nudge(0, -NUDGE)],
              ["adjust.down", () => nudge(0, NUDGE)],
              ["adjust.left", () => nudge(-NUDGE, 0)],
              ["adjust.right", () => nudge(NUDGE, 0)],
              ["adjust.zoomIn", () => zoomBy(ZOOM_STEP)],
              ["adjust.zoomOut", () => zoomBy(-ZOOM_STEP)],
            ] as const
          ).map(([key, run]) => (
            <button
              key={key}
              type="button"
              onClick={run}
              className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:left-4 focus-visible:top-4 focus-visible:rounded-sm focus-visible:bg-background focus-visible:px-3 focus-visible:py-2 focus-visible:text-sm"
            >
              {t(key)}
            </button>
          ))}
        </div>
      </div>

      {photos.length > 1 && (
        <div className="scrollbar-hide flex h-[70px] shrink-0 gap-2 overflow-x-auto px-4">
          {photos.map((p, i) => (
            <button
              key={p.key}
              type="button"
              disabled={p.gif}
              aria-label={t("adjust.slide.a11y", { i: i + 1, n: photos.length })}
              aria-current={i === index ? "true" : undefined}
              onClick={() => setIndex(i)}
              className={cn(
                "relative h-[70px] w-14 shrink-0 overflow-hidden rounded-md bg-surface disabled:opacity-40",
                STATE_LAYER,
                i === index && "ring-2 ring-white",
                FOCUS,
              )}
            >
              {p.previewUrl && (
                <img src={p.previewUrl} alt="" className="h-full w-full object-cover" />
              )}
            </button>
          ))}
        </div>
      )}

      <div className="shrink-0 bg-popover px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              const rest = { ...draft.crops };
              delete rest[photo.key];
              onEdit({ crops: rest });
            }}
            className={cn(
              "relative inline-flex h-10 items-center rounded-sm px-2 text-sm font-semibold text-muted-foreground",
              FOCUS,
              STATE_LAYER,
            )}
          >
            {t("adjust.reset")}
          </button>
        </div>
        <div className="mt-1 flex items-center gap-3">
          <div className="flex h-12 flex-1 rounded-2xl bg-surface p-1">
            {ASPECTS.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={a === draft.aspect}
                onClick={() => {
                  if (a === draft.aspect) return;
                  haptic("tick");
                  // The machine refits each crop at the new shape (FEED_FRAMES); before, they reset.
                  onEdit(FEED_FRAMES ? { aspect: a } : { aspect: a, crops: {} });
                }}
                className={cn(
                  "relative flex-1 rounded-xl text-sm font-semibold",
                  STATE_LAYER,
                  a === draft.aspect ? SEGMENT_ON : "text-muted-foreground",
                  FOCUS,
                )}
              >
                {aspectName(a)}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "relative h-12 shrink-0 rounded-full px-6 text-[15px] font-bold text-white",
              SEGMENT_ON,
              FOCUS,
              STATE_LAYER,
            )}
          >
            {t("adjust.done")}
          </button>
        </div>
      </div>
    </div>
  );
}
