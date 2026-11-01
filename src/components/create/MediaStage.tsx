import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import useEmblaCarousel from "embla-carousel-react";
import {
  AlertCircle,
  ChevronDown,
  Clapperboard,
  Crop,
  Film,
  House,
  Image as ImageIcon,
  ImageOff,
  ImagePlus,
  Scissors,
  VolumeX,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { BTN_SECONDARY, FOCUS, ICON_TILE } from "@/components/collab/ui";
import { rejectionCopy } from "@/lib/create/validatePicked";
import { collabEmpty } from "./collabLabels";
import { STATE_LAYER, asideWhen, useRangeLoop } from "./composerHooks";
import { formatDuration, formatSize, t } from "./copy";
import {
  aspectName,
  draftNoun,
  imageBox,
  photoCrop,
  readingRatio,
  slideFit,
  stageFit,
  stageRatio,
  stageWidth,
  visibleRect,
  wholeBoxStyle,
} from "./composerLogic";
import { cssFilter, opsFor, vignetteBackground } from "@/lib/create/looks";
import { paintFill } from "@/lib/create/softFill";
import { LocalPhotoFill } from "@/components/posts/PhotoFill";
import { fillSize, gifSetsShape, homeWindow, ratioName } from "@/lib/media/frames";
import { editedBytes, postedSeconds } from "@/lib/create/videoEdit";
import { EDIT_TOOLS, FEED_FRAMES, VIDEO_TRIM } from "./flags";
import type { Draft, LookEdit, PickedPhoto, Rejection, Trim } from "./types";

/** The layers the stage opens. */
export type StageLayer = "preview" | "cover" | "edit" | "aspectMenu";

/**
 * Holds the flow's one <video> while `active` (spec 2.5 rule 3): the element is moved in here, and
 * out again when another slot takes it or this one goes.
 */
export function VideoSlot({
  video,
  active,
  fit,
  className,
}: {
  video: HTMLVideoElement | null;
  active: boolean;
  fit: "cover" | "contain";
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!video || !host || !active) return;
    video.style.objectFit = fit;
    host.appendChild(video);
    return () => {
      if (video.parentNode === host) host.removeChild(video);
    };
  }, [video, active, fit]);
  return <div ref={ref} className={className} />;
}

/**
 * The skeleton's 1.2 s opacity pulse between 0.6 and 1 (none on the low tier). `solid` puts the
 * page colour under it, so it hides what it covers (the video while its cover is chosen).
 */
export function Skeleton({
  lowTier,
  solid,
  className,
  style,
}: {
  lowTier: boolean;
  solid?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (lowTier || !el || typeof el.animate !== "function") return;
    const anim = el.animate([{ opacity: 1 }, { opacity: 0.6 }, { opacity: 1 }], {
      duration: 1200,
      iterations: Infinity,
      easing: "ease-in-out",
    });
    return () => anim.cancel();
  }, [lowTier]);
  const pulse = (
    <div
      ref={ref}
      aria-hidden
      className={cn("bg-surface", solid ? "h-full w-full" : className)}
      style={solid ? undefined : style}
    />
  );
  return solid ? (
    <div aria-hidden className={cn("bg-background", className)} style={style}>
      {pulse}
    </div>
  ) : (
    pulse
  );
}

/**
 * Stage chips read on any photo (create-v3 2.2): a light inner ring and a soft shadow keep the dark
 * chip visible on a black photo, and long words stay on one line inside the stage.
 */
const CHIP_EDGE =
  "ring-1 ring-inset ring-white/20 shadow-[0_1px_3px_rgb(0_0_0/0.45)] whitespace-nowrap max-w-[calc(100%-24px)]";
export const CHIP = cn(
  "inline-flex h-7 items-center gap-1 rounded-full bg-chip-overlay px-2.5 text-xs font-semibold tabular-nums text-white",
  CHIP_EDGE,
);
/** A 36 px stage pill with a 48 px hit area. */
const PILL = cn(
  "relative inline-flex h-9 items-center gap-1.5 rounded-full bg-chip-overlay px-3 text-xs font-semibold text-white before:absolute before:-inset-1.5 before:content-['']",
  CHIP_EDGE,
  FOCUS,
  STATE_LAYER,
);

/**
 * The stage (spec S5 item 3): the media exactly as it will post. Photos take R (4:5 to 1.91:1),
 * each filling it or, at Original when its shape isn't R, shown whole over the soft fill it is
 * baked with (owner, 30 Oct 2026); with the post's look, swiped with embla. A Video, and with
 * FEED_FRAMES a Reel, shows whole between 9:20 and 16:9, a tall Reel with the part Home shows
 * outlined. Chips show the length and size, the slide count and the aspect; a tap elsewhere opens the
 * full preview. With EDIT_TOOLS the Cover and Adjust pills move to the tools row (create-v3 5.2).
 * While the pick is read it is a pulsing skeleton (S3); with nothing usable it is the empty
 * booking placeholder (S5-h) or the card that says why (S1-d copy).
 */
export function MediaStage({
  draft,
  readingFiles,
  empty,
  card,
  slide,
  onSlide,
  video,
  videoHere,
  canPlay,
  preparing,
  lowTier,
  menu = null,
  boxRef,
  onOpen,
  onPick,
  onGifShape,
  onTrimToReel,
}: {
  /** The draft shown; null while the first pick is read. */
  draft: Draft | null;
  /** The picked files while they are read (the skeleton takes their shape). */
  readingFiles: File[] | null;
  /** Nothing usable: the empty booking stage, or the card. */
  empty: boolean;
  card: Rejection | null;
  slide: number;
  onSlide: (i: number) => void;
  video: HTMLVideoElement | null;
  /** The stage holds the shared video (no layer has taken it). */
  videoHere: boolean;
  /** Autoplay may run: no layer over the stage and no cover being made. */
  canPlay: boolean;
  /** A cover is being made from the video: the skeleton covers it. */
  preparing: boolean;
  lowTier: boolean;
  /** A menu is open over the stage: the chips other than its anchor step aside. */
  menu?: "aspectMenu" | "typeMenu" | null;
  boxRef: Ref<HTMLDivElement>;
  onOpen: (layer: StageLayer, anchor: HTMLElement | null) => void;
  /** The empty stage or the card's "Choose another": the picker again, in this tap. */
  onPick: () => void;
  /** The shape chip while a GIF first sets R: why it can't change (FEED_FRAMES). */
  onGifShape?: () => void;
  /** A Reel-only booking's card kept the clip and this phone can trim it: "Trim to 1:30". */
  onTrimToReel?: () => void;
}) {
  if (readingFiles && (!draft || draft.media.length === 0)) {
    const ratio = readingRatio(readingFiles);
    return (
      <div className="px-4">
        <div
          ref={boxRef}
          className="relative mx-auto overflow-hidden rounded-2xl bg-surface"
          style={{ aspectRatio: `${ratio}`, width: stageWidth(ratio) }}
        >
          <Skeleton lowTier={lowTier} className="absolute inset-0" />
        </div>
      </div>
    );
  }

  if (!draft || empty || draft.media.length === 0) {
    if (card) {
      return <StageCard card={card} boxRef={boxRef} onPick={onPick} onTrimToReel={onTrimToReel} />;
    }
    if (draft?.collab) {
      const copy = collabEmpty(draft.collab, draft.kind);
      return (
        <div ref={boxRef} className="px-4">
          <button
            type="button"
            onClick={onPick}
            className={cn(
              "relative flex h-[240px] w-full flex-col items-center justify-center gap-3 rounded-2xl bg-surface px-6 text-center transition active:scale-[0.98] motion-reduce:transition-none",
              FOCUS,
              STATE_LAYER,
            )}
          >
            <span className="grid h-12 w-12 place-items-center rounded-full bg-gradient-primary">
              <ImagePlus className="h-6 w-6 text-background" aria-hidden />
            </span>
            <span className="font-display text-[17px] font-semibold leading-[22px]">
              {copy.title}
            </span>
            <span className="text-[13px] leading-[18px] text-muted-foreground">{copy.sub}</span>
          </button>
        </div>
      );
    }
    return (
      <div className="px-4">
        <div
          ref={boxRef}
          className="relative mx-auto overflow-hidden rounded-2xl bg-surface"
          style={{ aspectRatio: "0.8", width: stageWidth(0.8) }}
        >
          <Skeleton lowTier={lowTier} className="absolute inset-0" />
        </div>
      </div>
    );
  }

  const first = draft.media[0];
  const ratio = stageRatio(draft);
  const a11y = t("stage.a11y", { kind: draftNoun(draft) });

  if (first.type === "video") {
    // A Video shows whole on black, as Videos plays it; a Reel too (FEED_FRAMES), with the part
    // Home's 4:5 to 1.91:1 card shows outlined when Home cuts it.
    const toVideos = draft.kind === "Video";
    const aside = asideWhen(!!menu);
    const win =
      FEED_FRAMES && !toVideos && first.width > 0 && first.height > 0
        ? homeWindow(first.width / first.height, ratio)
        : null;
    return (
      <div className="px-4">
        <div
          ref={boxRef}
          className={cn(
            "relative mx-auto overflow-hidden rounded-2xl",
            FEED_FRAMES ? "bg-black" : "bg-surface",
            // Read: the box takes the clip's shape from the 4:5 skeleton with a short fade.
            FEED_FRAMES &&
              (lowTier ? "duration-[120ms]" : "duration-200") +
                " animate-in fade-in-0 motion-reduce:animate-none",
          )}
          style={{ aspectRatio: `${ratio}`, width: stageWidth(ratio) }}
        >
          {first.previewable ? (
            <>
              <StageVideo
                video={video}
                active={videoHere}
                fit={stageFit(draft.kind)}
                canPlay={canPlay && !preparing}
                range={draft.trim ?? null}
              />
              {win && !preparing && <HomeWindow at={win} />}
              {preparing && <Skeleton lowTier={lowTier} solid className="absolute -inset-px" />}
              <button
                type="button"
                aria-label={a11y}
                onClick={(e) => onOpen("preview", e.currentTarget)}
                className={cn("absolute inset-0 h-full w-full rounded-2xl", FOCUS, STATE_LAYER)}
              />
              {FEED_FRAMES && (
                <span
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute inset-x-3 top-3 flex items-start",
                    aside,
                  )}
                >
                  <span className={CHIP}>
                    {toVideos ? (
                      <Clapperboard className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <House className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {toVideos ? t("stage.dest.videos") : t("stage.dest.home")}
                    </span>
                  </span>
                </span>
              )}
              <div
                className={cn(
                  "pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between gap-2",
                  aside,
                )}
              >
                <span className={cn(CHIP, "min-w-0")}>
                  {/* What posts: the trimmed length and its size (create-v3 5.7). */}
                  {first.duration !== null
                    ? t("stage.meta", {
                        duration: formatDuration(postedSeconds(draft) ?? first.duration),
                        size: formatSize(editedBytes(draft)),
                      })
                    : formatSize(first.bytes)}
                </span>
                {VIDEO_TRIM && draft.mute && !preparing && (
                  <span aria-hidden className={cn(CHIP, "shrink-0")}>
                    <VolumeX className="h-3.5 w-3.5 shrink-0" />
                    {t("stage.muted")}
                  </span>
                )}
                {!preparing && !EDIT_TOOLS && (
                  <button
                    type="button"
                    onClick={(e) => onOpen("cover", e.currentTarget)}
                    className={cn(PILL, "pointer-events-auto")}
                  >
                    <ImageIcon className="h-4 w-4 shrink-0" aria-hidden />
                    {t("stage.cover")}
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
              <Film className="h-8 w-8 text-muted-foreground" aria-hidden />
              <p className="text-[15px] leading-[22px]">{t("nopreview.title")}</p>
              <p className="text-[13px] leading-[18px] text-muted-foreground">
                {t("nopreview.sub")}
              </p>
              <span className={cn(CHIP, "absolute bottom-3 left-3")}>
                {formatSize(first.bytes)}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }

  const photos = draft.media.filter((m): m is PickedPhoto => m.type === "photo");
  return (
    <PhotoStage
      draft={draft}
      photos={photos}
      ratio={ratio}
      slide={Math.min(slide, photos.length - 1)}
      onSlide={onSlide}
      a11y={a11y}
      lowTier={lowTier}
      menu={menu}
      boxRef={boxRef}
      onOpen={onOpen}
      onGifShape={onGifShape}
    />
  );
}

/**
 * The part of a Reel Home shows, over the Reel shown whole: outlined (1 px white/80), the rest
 * dimmed, with "Home shows this part" on its top edge, as the cover picker draws it.
 */
function HomeWindow({ at }: { at: { x: number; y: number; w: number; h: number } }) {
  const pct = (n: number) => `${Number((n * 100).toFixed(4))}%`;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
      <div
        className="absolute"
        style={{
          left: pct(at.x),
          top: pct(at.y),
          width: pct(at.w),
          height: pct(at.h),
          // The 1 px white/80 frame and the dimmed outside in one shadow list.
          boxShadow: "0 0 0 1px rgb(255 255 255 / 0.8), 0 0 0 9999px rgb(0 0 0 / 0.5)",
        }}
      >
        <span className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-black/70 px-2 py-0.5 text-[12px] font-semibold leading-4 text-white ring-1 ring-inset ring-white/30">
          {t("preview.homeWindow")}
        </span>
      </div>
    </div>
  );
}

/** The composer's fill canvas is the small fill scaled up this much, as the bake scales it. */
const FILL_UP = 8;

/**
 * The soft fill behind a whole photo, as the bake draws it (softFill.ts): the preview drawn very
 * small, scaled back up on a canvas the same way the bake does (the page then stretches it the
 * rest of the way), darkened, through the post's look.
 */
export function SoftFill({
  src,
  ratio,
  filter,
  className,
}: {
  src: string;
  ratio: number;
  filter?: string;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = fillSize(ratio);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let live = true;
    const img = new Image();
    img.onload = () => {
      const ctx = live ? canvas.getContext("2d") : null;
      const small = document.createElement("canvas");
      small.width = size.w;
      small.height = size.h;
      const sctx = small.getContext("2d");
      if (!ctx || !sctx || !img.naturalWidth || !img.naturalHeight) return;
      paintFill(sctx, img, img.naturalWidth, img.naturalHeight, ratio);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(small, 0, 0, size.w, size.h, 0, 0, canvas.width, canvas.height);
    };
    img.src = src;
    return () => {
      live = false;
    };
  }, [src, ratio, size.w, size.h]);
  return (
    <canvas
      ref={ref}
      aria-hidden
      width={size.w * FILL_UP}
      height={size.h * FILL_UP}
      className={cn("pointer-events-none absolute inset-0 h-full w-full", className)}
      style={filter ? { filter } : undefined}
    />
  );
}

/**
 * The shared video in the stage: muted, looping (inside the trim, create-v3 5.7), playing while
 * half of it is on screen.
 */
function StageVideo({
  video,
  active,
  fit,
  canPlay,
  range,
}: {
  video: HTMLVideoElement | null;
  active: boolean;
  fit: "cover" | "contain";
  canPlay: boolean;
  range: Trim | null;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState === "visible",
  );

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([e]) => setInView(e.isIntersecting && e.intersectionRatio >= 0.5),
      { threshold: [0, 0.5, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const play = active && canPlay && inView && pageVisible;
  useRangeLoop(video, play, range);
  useEffect(() => {
    if (!video || !active) return;
    video.muted = true;
    if (play) video.play().catch(() => {});
    else video.pause();
  }, [video, active, play]);

  return (
    <div ref={wrap} className="absolute inset-0">
      <VideoSlot video={video} active={active} fit={fit} className="h-full w-full" />
    </div>
  );
}

/** Photos: one slide per photo, cropped as they will post, swiped with embla. */
function PhotoStage({
  draft,
  photos,
  ratio,
  slide,
  onSlide,
  a11y,
  lowTier,
  menu,
  boxRef,
  onOpen,
  onGifShape,
}: {
  draft: Draft;
  photos: PickedPhoto[];
  ratio: number;
  slide: number;
  onSlide: (i: number) => void;
  a11y: string;
  lowTier: boolean;
  menu: "aspectMenu" | "typeMenu" | null;
  boxRef: Ref<HTMLDivElement>;
  onOpen: (layer: StageLayer, anchor: HTMLElement | null) => void;
  onGifShape?: () => void;
}) {
  const [viewport, embla] = useEmblaCarousel({ align: "start", containScroll: "trimSnaps" });
  const onSlideRef = useRef(onSlide);
  useEffect(() => {
    onSlideRef.current = onSlide;
  });

  useEffect(() => {
    if (!embla) return;
    const onSelect = () => onSlideRef.current(embla.selectedScrollSnap());
    embla.on("select", onSelect);
    return () => {
      embla.off("select", onSelect);
    };
  }, [embla]);

  // Embla re-reads the slides by itself when they change (watchSlides); the strip moves it here.
  useEffect(() => {
    if (embla && embla.selectedScrollSnap() !== slide) embla.scrollTo(slide, lowTier);
  }, [embla, slide, photos.length, lowTier]);

  const carousel = photos.length > 1;
  const shown = photos[slide] ?? photos[0];
  // A GIF first keeps its own shape: the chip names that shape, and a tap says why it stays.
  const gifShape = FEED_FRAMES && gifSetsShape(draft);
  const aspect = gifShape ? ratioName(ratio) : aspectName(draft.aspect);
  return (
    <div className="px-4">
      <div
        ref={boxRef}
        role={carousel ? "group" : undefined}
        aria-roledescription={carousel ? "carousel" : undefined}
        aria-label={carousel ? a11y : undefined}
        className="relative mx-auto overflow-hidden rounded-2xl bg-surface"
        style={{ aspectRatio: `${ratio}`, width: stageWidth(ratio) }}
      >
        <div ref={viewport} className="h-full overflow-hidden">
          <div className="flex h-full">
            {photos.map((p, i) => (
              <div
                key={p.key}
                role={carousel ? "group" : undefined}
                aria-roledescription={carousel ? "slide" : undefined}
                aria-label={
                  carousel ? t("stage.slide.a11y", { i: i + 1, n: photos.length }) : undefined
                }
                className="relative h-full min-w-0 shrink-0 grow-0 basis-full overflow-hidden"
              >
                <SlideImage photo={p} draft={draft} ratio={ratio} />
                <button
                  type="button"
                  aria-label={a11y}
                  onClick={(e) => onOpen("preview", e.currentTarget)}
                  className={cn("absolute inset-0 h-full w-full", FOCUS, STATE_LAYER)}
                />
              </div>
            ))}
          </div>
        </div>
        <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          <button
            type="button"
            aria-label={t(gifShape ? "stage.aspect.gif.a11y" : "stage.aspect.a11y", { aspect })}
            aria-haspopup={gifShape ? undefined : "menu"}
            aria-expanded={gifShape ? undefined : menu === "aspectMenu"}
            aria-disabled={gifShape || undefined}
            onClick={(e) => (gifShape ? onGifShape?.() : onOpen("aspectMenu", e.currentTarget))}
            className={cn(
              PILL,
              "pointer-events-auto gap-1",
              !gifShape && "pr-2.5",
              asideWhen(menu === "typeMenu"),
            )}
          >
            {t("stage.aspect", { aspect })}
            {!gifShape && <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden />}
          </button>
          {carousel && (
            <span className={cn(CHIP, asideWhen(!!menu))} aria-hidden>
              {t("stage.count", { i: slide + 1, n: photos.length })}
            </span>
          )}
        </div>
        {!shown.gif && !EDIT_TOOLS && (
          <div
            inert={!!menu}
            className={cn(
              // The full width, so the pill's max-width has a box to measure against.
              "pointer-events-none absolute inset-x-3 bottom-3 flex justify-end",
              asideWhen(!!menu),
            )}
          >
            <button
              type="button"
              onClick={(e) => onOpen("edit", e.currentTarget)}
              className={cn(PILL, "pointer-events-auto")}
            >
              <Crop className="h-4 w-4 shrink-0" aria-hidden />
              {t("stage.adjust")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One photo inside a box of `ratio`, showing exactly the frame that will post: filling the box, or
 * whole over the soft fill when `slideFit` says so (at Original, a photo of another shape the
 * creator hasn't cropped, and any GIF of another shape). It fades in over 200 ms. Without a preview
 * (the phone couldn't make one) it says so on the surface colour, never a blank dark block
 * (create-v3 2.4); the post still bakes from the original.
 *
 * The post's look shows as a CSS filter on the image and its vignette as an overlay on the box
 * (create-v3 5.10): a preview only, the bake makes the file. GIFs post as they are, so never.
 */
export function SlideImage({
  photo,
  draft,
  ratio,
  compact = false,
  className,
  look = true,
  edit,
  animate = false,
}: {
  photo: PickedPhoto;
  draft: Pick<Draft, "aspect" | "crops" | "edit">;
  ratio: number;
  /** A small tile (strip, switcher): the icon only. */
  compact?: boolean;
  className?: string;
  /** False shows the original (Compare). */
  look?: boolean;
  /** The edit to show instead of the draft's (a slider being dragged, a look tile). */
  edit?: LookEdit;
  /** The filter eases over 150 ms as it changes (the Edit layer, normal tier). */
  animate?: boolean;
}) {
  if (!photo.previewUrl) {
    return (
      <div
        className={cn(
          "absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface px-3 text-center",
          className,
        )}
      >
        <ImageOff
          className={cn("shrink-0 text-muted-foreground", compact ? "h-5 w-5" : "h-8 w-8")}
          aria-hidden
        />
        {compact ? (
          <span className="sr-only">{t("stage.noPreview")}</span>
        ) : (
          <span className="text-[13px] leading-[18px] text-muted-foreground">
            {t("stage.noPreview")}
          </span>
        )}
      </div>
    );
  }
  const sized = photo.width > 0 && photo.height > 0;
  const whole = sized && FEED_FRAMES && slideFit(draft, photo, ratio) === "contain";
  if (photo.gif) {
    // A GIF posts as it is, never cut nor baked: whole over the viewers' own fill (PhotoFill, not
    // the bake's) when its shape isn't the box's, so the stage shows what Home and the sheet show.
    return (
      <>
        {whole && <LocalPhotoFill src={photo.previewUrl} className={className} />}
        <img
          src={photo.previewUrl}
          alt=""
          draggable={false}
          className={cn(
            "absolute duration-200 animate-in fade-in-0",
            !whole && "inset-0 h-full w-full object-cover",
            className,
          )}
          style={whole ? wholeBoxStyle(photo.width, photo.height, ratio) : undefined}
        />
      </>
    );
  }
  if (!sized) {
    return (
      <img
        src={photo.previewUrl}
        alt=""
        draggable={false}
        className={cn(
          "absolute inset-0 h-full w-full object-cover duration-200 animate-in fade-in-0",
          className,
        )}
      />
    );
  }
  const shown = look ? opsFor(edit ?? draft.edit) : null;
  const filter = shown && shown.ops.length ? cssFilter(shown.ops) : undefined;
  const vignette = shown ? vignetteBackground(shown.vignette) : null;
  // Every slide is framed at R, the box's own ratio (FEED_FRAMES); before, each kept its aspect and
  // the box cut the middle. A whole photo sits in R over its fill instead (owner, 30 Oct 2026).
  const place = whole
    ? wholeBoxStyle(photo.width, photo.height, ratio)
    : imageBox(
        visibleRect(photoCrop(photo, FEED_FRAMES ? ratio : draft.aspect, draft.crops), ratio),
        photo.width,
        photo.height,
      );
  return (
    <>
      {whole && (
        <SoftFill
          src={photo.previewUrl}
          ratio={ratio}
          filter={filter}
          className={cn(
            animate && "transition-[filter] duration-150 motion-reduce:transition-none",
            className,
          )}
        />
      )}
      <img
        src={photo.previewUrl}
        alt=""
        draggable={false}
        className={cn(
          "absolute max-w-none select-none duration-200 animate-in fade-in-0",
          animate && "transition-[filter] duration-150 motion-reduce:transition-none",
          className,
        )}
        style={{ ...place, filter }}
      />
      {vignette && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ background: vignette }}
        />
      )}
    </>
  );
}

/**
 * Every picked file was refused for the booking: the card, in the stage (S1-d copy). A Reel-only
 * booking's card for a clip over 90 s adds "Trim to 1:30" where this phone can trim (create-v3
 * 5.7); the booking checks are unchanged.
 */
function StageCard({
  card,
  boxRef,
  onPick,
  onTrimToReel,
}: {
  card: Rejection;
  boxRef: Ref<HTMLDivElement>;
  onPick: () => void;
  onTrimToReel?: () => void;
}) {
  const copy = rejectionCopy(card);
  return (
    <div className="px-4">
      <div ref={boxRef} role="alert" className="rounded-xl bg-surface p-4">
        <div className="flex gap-3">
          <span className={cn(ICON_TILE, "bg-destructive/14")}>
            <AlertCircle className="h-[22px] w-[22px] text-destructive" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-[17px] font-semibold leading-[22px]">{copy.title}</p>
            <p className="mt-1 text-[15px] leading-[22px] text-muted-foreground">{copy.body}</p>
          </div>
        </div>
        {onTrimToReel && card.reason === "mismatch" && card.video && (
          <button
            type="button"
            aria-label={t("note.trimToReel.a11y")}
            onClick={onTrimToReel}
            className={cn(
              "relative mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-primary px-4 text-[15px] font-bold text-background",
              FOCUS,
              STATE_LAYER,
            )}
          >
            <Scissors className="h-[18px] w-[18px]" aria-hidden />
            {t("note.trimToReel")}
          </button>
        )}
        <button
          type="button"
          onClick={onPick}
          className={cn(BTN_SECONDARY, "relative mt-4 min-h-12", STATE_LAYER)}
        >
          {t("card.chooseAnother")}
        </button>
      </div>
    </div>
  );
}
