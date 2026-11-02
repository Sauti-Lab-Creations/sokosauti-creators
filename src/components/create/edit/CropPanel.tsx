import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { RotateCw } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { cn } from "@/lib/utils";
import { FOCUS, SEGMENT_ON } from "@/components/collab/ui";
import { t } from "@/components/create/copy";
import {
  NUDGE,
  ZOOM_STEP,
  aspectName,
  cropZoom,
  fitWindow,
  panCrop,
  photoCrop,
  savedCrop,
  zoomCrop,
} from "@/components/create/composerLogic";
import { STATE_LAYER } from "@/components/create/composerHooks";
import { PHOTO_ROTATE } from "@/components/create/flags";
import type { Aspect, CropRect, PickedPhoto } from "@/components/create/types";

/** Original first: the default, and the one that cuts nothing (owner, 30 Oct 2026). */
const ASPECTS: Aspect[] = ["original", "4:5", "1:1"];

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
 * Framing one photo (spec S7, create-v3 5.6): the whole photo with the window at R, as large as
 * fits `inset` px in from the edges; outside it is dimmed. Drag pans, pinch zooms 1× to 3× around
 * the fingers, double-tap toggles 1× and 2×, and a thirds grid shows while moving. Hidden buttons
 * do the same for TalkBack. The crop is in the photo's (turned) pixels and is baked in at Post.
 * `filter` shows the post's look on the photo while it is framed.
 */
export function CropCanvas({
  photo,
  ratio,
  crops,
  filter = "none",
  inset = 24,
  onCommit,
}: {
  photo: PickedPhoto;
  ratio: number;
  crops: Record<string, CropRect>;
  filter?: string;
  inset?: number;
  onCommit: (crop: CropRect) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState({ w: 0, h: 0 });
  const [live, setLive] = useState<CropRect | null>(null);
  const [moving, setMoving] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ at: number; x: number; y: number } | null>(null);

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

  // Another photo, or this one turned: nothing half-dragged carries over.
  useEffect(() => {
    gesture.current = null;
    setLive(null);
    setMoving(false);
  }, [photo.key, photo.width, photo.height]);

  const W = photo.width;
  const H = photo.height;
  const crop = live ?? photoCrop(photo, ratio, crops);
  const win = fitWindow(canvas.w, canvas.h, ratio, inset);
  const winLeft = (canvas.w - win.w) / 2;
  const winTop = (canvas.h - win.h) / 2;
  const scale = crop.w > 0 ? win.w / crop.w : 1;

  const commit = (c: CropRect) => onCommit(savedCrop(c, W, H));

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

  const imgW = W * scale;
  const imgH = H * scale;
  const imgX = winLeft - crop.x * scale;
  const imgY = winTop - crop.y * scale;

  return (
    <div
      ref={canvasRef}
      // Focusable, so a touch keeps focus (and Escape) inside the layer.
      tabIndex={-1}
      className="relative h-full w-full touch-none select-none overflow-hidden outline-none"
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
            filter: filter === "none" ? undefined : filter,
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
  );
}

/** The photo-shape segmented control: Original | 4:5 | 1:1, the same as the aspect menu. */
export function ShapeControl({
  aspect,
  onAspect,
  className,
}: {
  aspect: Aspect;
  onAspect: (a: Aspect) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={t("crop.shape.a11y")}
      className={cn("flex h-12 rounded-2xl bg-surface p-1", className)}
    >
      {ASPECTS.map((a) => (
        <button
          key={a}
          type="button"
          aria-pressed={a === aspect}
          onClick={() => {
            if (a === aspect) return;
            haptic("tick");
            onAspect(a);
          }}
          className={cn(
            // 40 tall inside the 48 px control, with a 48 px hit area.
            "relative flex-1 rounded-xl text-sm font-semibold before:absolute before:-inset-y-1 before:inset-x-0 before:content-['']",
            STATE_LAYER,
            a === aspect ? SEGMENT_ON : "text-muted-foreground",
            FOCUS,
          )}
        >
          {aspectName(a)}
        </button>
      ))}
    </div>
  );
}

/**
 * The Crop tab's panel (create-v3 5.6, 128 px): the photo shape for the whole post, then Rotate
 * (a quarter turn clockwise; a ring spins on it while the turned preview is made) and Reset (this
 * photo's crop and rotation).
 */
export function CropPanel({
  aspect,
  index,
  count,
  canReset,
  rotating,
  shapeNote = null,
  whole = false,
  onAspect,
  onRotate,
  onReset,
}: {
  aspect: Aspect;
  /** The photo being framed, 0-based, and how many photos the post has. */
  index: number;
  count: number;
  canReset: boolean;
  rotating: boolean;
  /** The photo posts whole (no crop yet): the window is only an offer until it is moved. */
  whole?: boolean;
  /** Why the shape can't change (a GIF first keeps its own), shown in the control's place. */
  shapeNote?: string | null;
  onAspect: (a: Aspect) => void;
  onRotate: () => void;
  onReset: () => void;
}) {
  return (
    <div className="px-4 pt-2">
      {shapeNote ? (
        <p className="flex min-h-12 items-center rounded-2xl bg-surface px-4 py-2 text-[13px] leading-[18px] text-muted-foreground">
          {shapeNote}
        </p>
      ) : (
        <>
          <ShapeControl aspect={aspect} onAspect={onAspect} />
          {/* One photo cropped: the post keeps only the frame's part (Home shows all of it). */}
          <p className="mt-1.5 text-[12px] leading-4 text-muted-foreground">
            {whole ? t("crop.whole") : count > 1 ? t("crop.shapeAll") : t("crop.cut")}
          </p>
        </>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        {PHOTO_ROTATE ? (
          <button
            type="button"
            aria-label={t("crop.rotate.a11y", { i: index + 1 })}
            aria-busy={rotating || undefined}
            onClick={() => {
              if (rotating) return;
              haptic("tick");
              onRotate();
            }}
            className={cn(
              "relative inline-flex h-12 items-center gap-2 rounded-full px-4 text-[15px] font-semibold",
              FOCUS,
              STATE_LAYER,
            )}
          >
            {rotating ? (
              <span
                aria-hidden
                className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none"
              />
            ) : (
              <RotateCw className="h-5 w-5" strokeWidth={1.75} aria-hidden />
            )}
            {t("crop.rotate")}
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled={!canReset || rotating}
          aria-label={t("crop.reset.a11y", { i: index + 1 })}
          onClick={onReset}
          className={cn(
            "relative inline-flex h-12 items-center rounded-full px-4 text-[15px] font-semibold text-muted-foreground disabled:opacity-40",
            FOCUS,
            STATE_LAYER,
          )}
        >
          {t("crop.reset")}
        </button>
      </div>
    </div>
  );
}
