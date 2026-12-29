// The Edit layer (create-v3 5.3), a lazy chunk the tools row opens: Looks, Light and Crop for the
// post's photos, on black, with Compare. One history entry for the whole layer (R8): switching tabs
// adds none. Back and Done both keep the changes; each panel has its own Reset. The look and light
// apply to every photo and are baked into the files at Post (V-1); here they are a CSS preview.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowLeft, Check, Columns2, Crop, SunMedium, Wand2 } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import { cssFilter, editOf, lookById, opsFor } from "@/lib/create/looks";
import type { VideoFacts } from "@/lib/create/videoEdit";
import { gifSetsShape } from "@/lib/media/frames";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { fitWindow, slideFit, slideKeyStep, slideRatio, stripThumbHeight } from "./composerLogic";
import { EASE_DECEL, LOW_TIER_MS, STATE_LAYER, usePresence } from "./composerHooks";
import { t } from "./copy";
import { editTabs, type DraftPatch } from "./createMachine";
import { CropCanvas, CropPanel } from "./edit/CropPanel";
import { LightPanel } from "./edit/LightPanel";
import { lookName } from "./edit/editLabels";
import { LooksPanel } from "./edit/LooksPanel";
import { VideoEditScreen } from "./edit/VideoEdit";
import { FEED_FRAMES } from "./flags";
import { SlideImage } from "./MediaStage";
import type {
  Draft,
  EditTab,
  LightTool,
  LookEdit,
  LookId,
  PickedPhoto,
  Rotation,
  Trim,
} from "./types";

/** localStorage: the "Press and hold" hint was shown once. */
const HOLD_HINT_KEY = "sokosauti.create.holdHint";
/** A press this long on the photo shows the original. */
const HOLD_MS = 150;

function hintSeen(): boolean {
  try {
    return localStorage.getItem(HOLD_HINT_KEY) === "1";
  } catch {
    return true;
  }
}

function markHintSeen() {
  try {
    localStorage.setItem(HOLD_HINT_KEY, "1");
  } catch {
    // Storage blocked: the hint may show again next time.
  }
}

export type EditLayerProps = {
  open: boolean;
  draft: Draft;
  tab: EditTab;
  /** The stage's photo when the layer opened. */
  startSlide: number;
  lowTier: boolean;
  /** The key of a photo whose turned preview is being made, else null. */
  rotating: string | null;
  onTab: (tab: EditTab) => void;
  onLook: (look: LookId) => void;
  onStrength: (n: number) => void;
  onLight: (tool: LightTool, value: number) => void;
  onResetLight: () => void;
  /** Crops and the photo shape. */
  onEdit: (patch: DraftPatch) => void;
  /** Turn a photo to `rotation` (a new preview is made, then ROTATE). */
  onRotate: (photo: PickedPhoto, rotation: Rotation) => void;
  onClose: () => void;
  /** A video's Trim and Sound (create-v3 5.7): what the support check learnt, the flow's video. */
  video?: {
    facts: VideoFacts | null;
    element: HTMLVideoElement | null;
    strips: Map<string, string[]>;
    onTrim: (range: Trim) => void;
    onMute: (on: boolean) => void;
  };
};

export default function EditLayer(props: EditLayerProps) {
  const { mounted, shown } = usePresence(props.open, props.lowTier ? LOW_TIER_MS : 300);
  if (!mounted) return null;
  const v = props.video;
  if (props.draft.media[0]?.type === "video") {
    if (!v) return null;
    return (
      <VideoEditScreen
        open={props.open}
        shown={shown}
        draft={props.draft}
        tab={props.tab}
        facts={v.facts}
        video={v.element}
        strips={v.strips}
        lowTier={props.lowTier}
        onTab={props.onTab}
        onTrim={v.onTrim}
        onMute={v.onMute}
        onClose={props.onClose}
      />
    );
  }
  return <EditScreen {...props} shown={shown} />;
}

const TAB_ICON = { looks: Wand2, light: SunMedium, crop: Crop } as const;

function tabLabel(tab: EditTab): string {
  if (tab === "looks") return t("edit.tab.looks");
  if (tab === "light") return t("edit.tab.light");
  return t("edit.tab.crop");
}

function EditScreen({
  shown,
  draft,
  tab,
  startSlide,
  lowTier,
  rotating,
  onTab,
  onLook,
  onStrength,
  onLight,
  onResetLight,
  onEdit,
  onRotate,
  onClose,
}: EditLayerProps & { shown: boolean }) {
  const photos = draft.media.filter((m): m is PickedPhoto => m.type === "photo");
  const editable = photos.filter((p) => !p.gif);
  const firstOk = (from: number) => {
    const order = [...photos.keys()].map((i) => (from + i) % photos.length);
    return order.find((i) => !photos[i]?.gif) ?? 0;
  };
  const [index, setIndex] = useState(() => firstOk(Math.max(0, startSlide)));
  const photo = photos[Math.min(index, photos.length - 1)];
  const tabs = editTabs(draft);
  const current = tabs.includes(tab) ? tab : (tabs[0] ?? "crop");

  // A slider being dragged shows here before it is committed to the draft.
  const [live, setLive] = useState<LookEdit | null>(null);
  const edit = live ?? editOf(draft.edit);
  const [compareOn, setCompareOn] = useState(false);
  const [holding, setHolding] = useState(false);
  const comparing = compareOn || holding;
  const [said, setSaid] = useState("");
  const [hint, setHint] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const titleRef = useRef<HTMLHeadingElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const slidesRef = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState({ w: 0, h: 0 });

  useEffect(() => pushThemeColor(THEME_COLORS.media), []);

  // Focus on the title as it opens; the composer puts it back on the tool that opened it when it
  // closes (the composer is inert behind this, so the opener can't be read here).
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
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

  // "Press and hold to see the original", once, for 3 s.
  useEffect(() => {
    if (hintSeen()) return;
    markHintSeen();
    setHint(true);
    const timer = setTimeout(() => setHint(false), 3000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(
    () => () => {
      if (holdTimer.current) clearTimeout(holdTimer.current);
    },
    [],
  );

  // The compare state is spoken as it changes.
  const firstCompare = useRef(true);
  useEffect(() => {
    if (firstCompare.current) {
      firstCompare.current = false;
      return;
    }
    setSaid(comparing ? t("edit.showingOriginal") : t("edit.showingEdit"));
  }, [comparing]);

  if (!photo) return null;
  const ratio = slideRatio(draft, photo);
  const lookTabs = current === "looks" || current === "light";
  const filter = comparing ? "none" : cssFilter(opsFor(edit).ops);
  const box = fitWindow(canvas.w, canvas.h, ratio, 16);
  const title =
    current === "crop" && photos.length > 1
      ? t("edit.title.slide", { i: index + 1, n: photos.length })
      : t("edit.title");

  const startHold = (e: PointerEvent<HTMLDivElement>) => {
    if (!lookTabs || e.button > 0) return;
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      setHolding(true);
      setHint(false);
    }, HOLD_MS);
  };
  const endHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    setHolding(false);
  };

  // The photo switcher: arrows, Home and End move the choice (and focus), past GIFs.
  const onSlideKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = slideKeyStep(
      photos.map((p) => !!p.gif),
      index,
      e.key,
    );
    if (next === null) return;
    e.preventDefault();
    if (next !== index) setIndex(next);
    requestAnimationFrame(() =>
      slidesRef.current?.querySelector<HTMLElement>(`[data-slide="${next}"]`)?.focus(),
    );
  };

  // Tabs: arrows move and select (automatic activation); no history entry.
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length];
    onTab(next);
    requestAnimationFrame(() =>
      tabsRef.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus(),
    );
  };

  const motion = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-[opacity,transform] duration-300 motion-reduce:transition-opacity motion-reduce:duration-[120ms]";
  const rise = lowTier ? "" : "translate-y-full motion-reduce:translate-y-0";
  const thumbH = stripThumbHeight(ratio);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="composer-edit-title"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
      style={{ transitionTimingFunction: lowTier ? "linear" : EASE_DECEL }}
      className={cn(
        "fixed inset-0 z-[80] mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-black text-white",
        motion,
        shown ? "translate-y-0 opacity-100" : cn("opacity-0", rise),
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-1">
        <button
          type="button"
          aria-label={t("edit.back.a11y")}
          onClick={onClose}
          className={cn(
            "relative grid h-12 w-12 shrink-0 place-items-center rounded-full",
            FOCUS,
            STATE_LAYER,
          )}
        >
          <ArrowLeft className="h-6 w-6" aria-hidden />
        </button>
        <h2
          ref={titleRef}
          id="composer-edit-title"
          tabIndex={-1}
          className="min-w-0 flex-1 truncate font-display text-lg font-bold leading-6 outline-none"
        >
          {title}
        </h2>
        <button
          type="button"
          aria-label={t("edit.compare.a11y")}
          aria-pressed={compareOn}
          onClick={() => setCompareOn((v) => !v)}
          className={cn(
            "relative grid h-12 w-12 shrink-0 place-items-center rounded-full",
            compareOn && "bg-white/15",
            FOCUS,
            STATE_LAYER,
          )}
        >
          <Columns2 className="h-6 w-6" aria-hidden />
        </button>
        <button
          type="button"
          onClick={onClose}
          className={cn(
            "relative mr-1 h-12 min-w-16 shrink-0 rounded-full px-3 text-[15px] font-bold leading-5 text-primary",
            FOCUS,
            STATE_LAYER,
          )}
        >
          {t("edit.done")}
        </button>
      </div>

      <div
        ref={canvasRef}
        className="relative min-h-0 flex-1 select-none"
        onPointerDown={startHold}
        onPointerUp={endHold}
        onPointerCancel={endHold}
        onPointerLeave={endHold}
        onContextMenu={(e) => e.preventDefault()}
      >
        {current === "crop" ? (
          <CropCanvas
            photo={photo}
            ratio={ratio}
            crops={draft.crops}
            filter={filter}
            inset={16}
            onCommit={(c) => onEdit({ crops: { ...draft.crops, [photo.key]: c } })}
          />
        ) : (
          box.w > 0 && (
            <div
              className="absolute overflow-hidden rounded-xl bg-surface"
              style={{
                left: (canvas.w - box.w) / 2,
                top: (canvas.h - box.h) / 2,
                width: box.w,
                height: box.h,
              }}
            >
              <SlideImage
                photo={photo}
                draft={draft}
                ratio={ratio}
                edit={edit}
                look={!comparing}
                animate={!lowTier}
              />
            </div>
          )
        )}
        {comparing && box.w > 0 && (
          <span
            className="pointer-events-none absolute inline-flex h-7 items-center rounded-full bg-chip-overlay px-2.5 text-xs font-semibold text-white ring-1 ring-inset ring-white/20"
            style={{
              left: (canvas.w - box.w) / 2 + 12,
              top: (canvas.h - box.h) / 2 + 12,
            }}
          >
            {t("edit.before")}
          </span>
        )}
        {hint && lookTabs && box.w > 0 && (
          <span
            className="pointer-events-none absolute left-1/2 inline-flex -translate-x-1/2 items-center whitespace-nowrap rounded-full bg-chip-overlay px-3 py-1.5 text-[13px] leading-[18px] text-white ring-1 ring-inset ring-white/20 duration-200 animate-in fade-in-0"
            style={{ top: (canvas.h + box.h) / 2 - 44 }}
          >
            {t("edit.hold")}
          </span>
        )}
      </div>

      {current === "crop" && photos.length > 1 && (
        <div
          ref={slidesRef}
          role="radiogroup"
          aria-label={t("edit.slides.a11y")}
          onKeyDown={onSlideKey}
          className="scrollbar-hide flex h-14 shrink-0 items-center gap-2 overflow-x-auto px-4"
        >
          {photos.map((p, i) => {
            const on = i === index;
            return (
              <button
                key={p.key}
                type="button"
                role="radio"
                data-slide={i}
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                aria-disabled={p.gif || undefined}
                aria-label={t("edit.slide.a11y", { i: i + 1, n: photos.length })}
                onClick={() => {
                  if (p.gif) return;
                  setIndex(i);
                }}
                className={cn(
                  // 40 wide, with a 48 px hit area.
                  "relative h-[50px] w-10 shrink-0 overflow-hidden rounded-md bg-surface before:absolute before:-inset-x-1 before:inset-y-0 before:content-['']",
                  p.gif && "opacity-40",
                  STATE_LAYER,
                  FOCUS,
                )}
              >
                <span
                  className="absolute inset-x-0 top-1/2 -translate-y-1/2 overflow-hidden"
                  style={{ height: Math.round((thumbH * 40) / 64) }}
                >
                  <SlideImage photo={p} draft={draft} ratio={ratio} compact />
                </span>
                {on && (
                  <>
                    <span
                      aria-hidden
                      className="absolute inset-0 rounded-md outline outline-2 -outline-offset-2 outline-foreground"
                    />
                    <span
                      aria-hidden
                      className="absolute right-0.5 top-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-white text-black"
                    >
                      <Check className="h-2.5 w-2.5" strokeWidth={3} />
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div
        id="composer-edit-panel"
        role="tabpanel"
        aria-labelledby={`composer-edit-tab-${current}`}
        key={current}
        className={cn(
          "max-h-[168px] shrink-0 overflow-y-auto",
          lowTier ? "duration-[120ms]" : "duration-150",
          "animate-in fade-in-0 motion-reduce:animate-none",
        )}
      >
        {current === "looks" && (
          <LooksPanel
            photo={photo}
            draft={draft}
            ratio={ratio}
            edit={edit}
            photos={editable.length}
            onLook={(id) => {
              setLive(null);
              onLook(id);
              setSaid(t("looks.applied", { name: lookName(lookById(id)) }));
            }}
            onStrength={(n) => setLive({ ...edit, strength: n })}
            onStrengthCommit={(n) => {
              onStrength(n);
              setLive(null);
            }}
          />
        )}
        {current === "light" && (
          <LightPanel
            light={edit.light}
            onChange={(tool, v) => setLive({ ...edit, light: { ...edit.light, [tool]: v } })}
            onCommit={(tool, v) => {
              onLight(tool, v);
              setLive(null);
            }}
            onReset={() => {
              setLive(null);
              onResetLight();
            }}
            announce={setSaid}
          />
        )}
        {current === "crop" && (
          <CropPanel
            aspect={draft.aspect}
            index={index}
            count={photos.length}
            canReset={!!draft.crops[photo.key] || !!photo.rotation}
            rotating={rotating === photo.key}
            shapeNote={FEED_FRAMES && gifSetsShape(draft) ? t("aspect.gif") : null}
            whole={slideFit(draft, photo, ratio) === "contain"}
            onAspect={(a) => onEdit(FEED_FRAMES ? { aspect: a } : { aspect: a, crops: {} })}
            onRotate={() => onRotate(photo, (((photo.rotation ?? 0) + 90) % 360) as Rotation)}
            onReset={() => {
              haptic("tick");
              const rest = { ...draft.crops };
              delete rest[photo.key];
              onEdit({ crops: rest });
              if (photo.rotation) onRotate(photo, 0);
            }}
          />
        )}
      </div>

      <div
        ref={tabsRef}
        role="tablist"
        aria-label={t("edit.tabs.a11y")}
        onKeyDown={onTabKey}
        className="flex shrink-0 border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
      >
        {tabs.map((k) => {
          if (k !== "looks" && k !== "light" && k !== "crop") return null;
          const Icon = TAB_ICON[k];
          const on = k === current;
          return (
            <button
              key={k}
              type="button"
              role="tab"
              id={`composer-edit-tab-${k}`}
              data-tab={k}
              aria-selected={on}
              aria-controls="composer-edit-panel"
              tabIndex={on ? 0 : -1}
              onClick={() => {
                if (!on) onTab(k);
              }}
              className={cn(
                "relative flex h-14 min-w-12 flex-1 flex-col items-center justify-center gap-0.5",
                on ? "text-foreground" : "text-white/60",
                STATE_LAYER,
                FOCUS,
              )}
            >
              {on && (
                <span
                  aria-hidden
                  className="absolute inset-x-6 top-0 h-[3px] rounded-b-full bg-foreground"
                />
              )}
              <Icon className="h-6 w-6" strokeWidth={1.75} aria-hidden />
              <span className="text-[12px] font-semibold leading-4">{tabLabel(k)}</span>
            </button>
          );
        })}
      </div>

      <div aria-live="polite" className="sr-only">
        {said}
      </div>
    </div>
  );
}
