import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import { cn } from "@/lib/utils";
import { FOCUS, SEGMENT_ON } from "@/components/collab/ui";
import { t } from "./copy";
import { aspectName, slideRatio } from "./composerLogic";
import { CropCanvas, ShapeControl } from "./edit/CropPanel";
import { FEED_FRAMES } from "./flags";
import { LOW_TIER_MS, STATE_LAYER, usePresence } from "./composerHooks";
import type { DraftPatch } from "./createMachine";
import { M3Menu, type MenuAnchor } from "./TypeMenu";
import type { Aspect, Draft, PickedPhoto } from "./types";

/** Original first: the default, and the one that cuts nothing (owner, 30 Oct 2026). */
const ASPECTS: Aspect[] = ["original", "4:5", "1:1"];

/**
 * A row's subtitle; in a carousel, Original names photo 1's shape ("3:2"), used for every photo.
 * FEED_FRAMES off: Original cuts a photo past Home's limits to them, so the old line.
 */
function aspectSub(a: Aspect, carouselRatio: string | null): string {
  if (a === "4:5") return t("aspect.45.sub");
  if (a === "1:1") return t("aspect.11.sub");
  if (!FEED_FRAMES) return t("aspect.orig.sub.legacy");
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

/**
 * Adjust (spec S7), the layer EDIT_TOOLS replaces (create-v3 5.3): a full-screen layer on black
 * where the creator frames each photo (CropCanvas). The window keeps the chosen aspect, as large
 * as fits with a 24 px inset; outside it is dimmed. Drag pans, pinch zooms 1× to 3× around the
 * fingers, double-tap toggles 1× and 2×, and a thirds grid shows while moving. Hidden buttons do
 * the same for TalkBack. The crop is kept in source pixels and baked in by the photo worker at
 * Post. Back and Done keep the changes.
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

  useEffect(() => pushThemeColor(THEME_COLORS.media), []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    titleRef.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);

  if (!photo) return null;
  // The window is R for every photo (create-v3 1.4 item 3): what is framed here is what posts.
  const ratio = slideRatio(draft, photo);

  const fade = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-opacity duration-200 ease-standard";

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

      <div className="relative min-h-0 flex-1">
        <CropCanvas
          photo={photo}
          ratio={ratio}
          crops={draft.crops}
          onCommit={(c) => onEdit({ crops: { ...draft.crops, [photo.key]: c } })}
        />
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
          <ShapeControl
            className="flex-1"
            aspect={draft.aspect}
            // The machine refits each crop at the new shape (FEED_FRAMES); before, they reset.
            onAspect={(a) => onEdit(FEED_FRAMES ? { aspect: a } : { aspect: a, crops: {} })}
          />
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
