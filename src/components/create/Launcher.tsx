// The Create launcher (spec S1): a bottom sheet that grows out of the + button with Upload where
// the thumb already is, Record and Take photo above it, and any brand work still owed. It paints
// straight from local state: nothing on it waits for the network (brand work fades in when its
// query has data). Its states: default, brand work, signed out (S1-c), the error card after a
// rejected pick (S1-d), the recovery banner after Android closed the app (S1-e) and the camera
// hint (S1-f). Taps send PICK to the flow machine, which clicks the picker inside the same tap.
import { AlertCircle, Camera, ImagePlus, Info, Video, X } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { BTN_GRADIENT, BTN_SECONDARY, FOCUS, ICON_TILE, PRESS } from "@/components/collab/ui";
import { rejectionCopy } from "@/lib/create/validatePicked";
import { cn } from "@/lib/utils";
import { BrandWorkList } from "./BrandWorkList";
import { t } from "./copy";
import type { LauncherIntent } from "./createMachine";
import { dispatchCreate } from "./createStore";
import { dragDismisses } from "./flowShell";
import { STATE_LAYER, ripple, usePresence } from "./shellUi";
import type { CollabContext, CreateMe, LauncherFlow } from "./types";

/** Where a launcher link leaves the flow for. */
export type LeaveTo = "/collaborations" | "/auth";

export type LauncherProps = {
  /** The launcher is on screen (also under the picker and under the composer). */
  show: boolean;
  /** Its card, banner and hint. */
  state: LauncherFlow;
  /** The composer covers it: out of the tab order and the accessibility tree. */
  covered: boolean;
  /** Post was tapped: the sheet fades and drops 16 px while the thumbnail flies. */
  handingOff: boolean;
  /** How long the exit runs once `show` turns false (0 after a predictive back). */
  exitMs: number;
  me: CreateMe | null;
  lowTier: boolean;
  /** "See all in Collabs" and "Sign in": leave the flow for another page. */
  onLeave: (to: LeaveTo) => void;
  /** The error card's "Choose another": the same picker again. */
  onChooseAnother: () => void;
};

const ENTER = "300ms var(--ease-emph-decel)";

function close() {
  dispatchCreate({ type: "CLOSE" });
}

function pick(intent: LauncherIntent, collab?: CollabContext) {
  dispatchCreate({ type: "PICK", intent, collab });
}

export function Launcher(p: LauncherProps) {
  const { mounted, open } = usePresence(p.show, p.exitMs);
  const sheetRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const downOnScrim = useRef(false);
  const drag = useRef<{
    id: number;
    y0: number;
    height: number;
    last: { y: number; t: number };
    prev: { y: number; t: number };
  } | null>(null);
  // A drag that dismissed the sheet: the exit slides on from where the finger left it.
  const [dragExit, setDragExit] = useState<number | null>(null);

  // Focus moves to the title when the launcher opens, and again when the composer leaves it.
  useEffect(() => {
    if (mounted && p.show && !p.covered) titleRef.current?.focus({ preventScroll: true });
  }, [mounted, p.show, p.covered]);

  useEffect(() => {
    if (p.show) setDragExit(null);
  }, [p.show]);

  if (!mounted) return null;

  const visible = open && !p.handingOff;
  const exit = p.handingOff
    ? "250ms var(--ease-emph-accel)"
    : `${p.exitMs}ms var(--ease-emph-accel)`;
  const sheetStyle: CSSProperties = p.lowTier
    ? { opacity: visible ? 1 : 0, transition: "opacity 120ms linear" }
    : {
        transform:
          dragExit !== null
            ? `translateY(${dragExit}px)`
            : visible
              ? "none"
              : p.handingOff
                ? "translateY(16px)"
                : "translateY(24px) scale(0.92)",
        opacity: visible || dragExit !== null ? 1 : 0,
        transformOrigin: "calc(100% - 44px) 100%",
        transition: visible
          ? `transform ${ENTER}, opacity ${ENTER}`
          : `transform ${exit}, opacity ${exit}`,
      };
  const scrimStyle: CSSProperties = {
    opacity: visible ? 1 : 0,
    pointerEvents: visible ? "auto" : "none",
    transition: `opacity ${p.lowTier ? 120 : 200}ms linear`,
  };

  const onDragDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button") || !sheetRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = { y: e.clientY, t: e.timeStamp };
    drag.current = {
      id: e.pointerId,
      y0: e.clientY,
      height: sheetRef.current.offsetHeight,
      last: now,
      prev: now,
    };
    sheetRef.current.style.transition = "none";
  };
  const onDragMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !sheetRef.current) return;
    d.prev = d.last;
    d.last = { y: e.clientY, t: e.timeStamp };
    sheetRef.current.style.transform = `translateY(${Math.max(0, e.clientY - d.y0)}px)`;
  };
  const onDragEnd = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = sheetRef.current;
    if (!d || d.id !== e.pointerId || !el) return;
    drag.current = null;
    const dy = Math.max(0, e.clientY - d.y0);
    const velocity = (d.last.y - d.prev.y) / Math.max(1, d.last.t - d.prev.t);
    if (e.type === "pointerup" && dragDismisses({ dy, height: d.height, velocity })) {
      setDragExit(d.height);
      close();
      return;
    }
    // Not far or fast enough: spring back.
    el.style.transition = "transform 250ms var(--ease-standard)";
    el.style.transform = "none";
  };

  const card = p.state.card;
  const cardCopy = card ? rejectionCopy(card) : null;

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[70] touch-none bg-scrim"
        style={scrimStyle}
        onPointerDown={(e) => {
          downOnScrim.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (downOnScrim.current && e.target === e.currentTarget) close();
          downOnScrim.current = false;
        }}
      />
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-title"
        inert={p.covered || p.handingOff || !p.show}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
        }}
        className="fixed inset-x-0 bottom-0 z-[70] mx-auto max-h-dvh w-full max-w-[480px] overflow-y-auto overscroll-contain rounded-t-[28px] bg-popover px-4 pb-[calc(max(16px,env(safe-area-inset-bottom))+8px)] shadow-[var(--highlight-top)]"
        style={sheetStyle}
      >
        <div
          className="touch-none select-none"
          onPointerDown={onDragDown}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        >
          <div className="flex h-5 justify-center pt-2" aria-hidden="true">
            <span className="h-1 w-8 rounded-[2px] bg-[#3A342F]" />
          </div>
          <div className="flex h-12 items-center justify-between">
            <h2
              id="create-title"
              ref={titleRef}
              tabIndex={-1}
              className="font-display text-[20px] font-bold leading-[26px] outline-none"
            >
              {t("launcher.title")}
            </h2>
            <button
              type="button"
              onClick={close}
              aria-label={t("launcher.close.a11y")}
              className={cn(
                FOCUS,
                "group relative -mr-3 grid h-12 w-12 place-items-center overflow-hidden rounded-full text-muted-foreground",
              )}
            >
              <span aria-hidden="true" className={STATE_LAYER} />
              <X className="h-[22px] w-[22px]" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="pt-2">
          {p.state.banner ? (
            <div className="mb-3 flex min-h-14 items-center gap-3 rounded-lg bg-surface pl-4">
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
              <p className="min-w-0 flex-1 py-2 text-[13px] leading-[18px]">
                {p.state.banner === "camera" ? t("banner.camera") : t("banner.picker")}
              </p>
              <button
                type="button"
                onClick={() => dispatchCreate({ type: "DISMISS", what: "banner" })}
                aria-label={t("banner.dismiss.a11y")}
                className={cn(
                  FOCUS,
                  "group relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full text-muted-foreground",
                )}
              >
                <span aria-hidden="true" className={STATE_LAYER} />
                <X className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {cardCopy ? (
            <div role="alert" className="mb-3 rounded-xl bg-surface p-4">
              <div className="flex gap-3">
                <span className={cn(ICON_TILE, "bg-destructive/14 text-destructive")}>
                  <AlertCircle className="h-[22px] w-[22px]" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-[17px] font-semibold leading-[22px]">
                    {cardCopy.title}
                  </p>
                  <p className="mt-1 text-[15px] leading-[22px] text-muted-foreground">
                    {cardCopy.body}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={p.onChooseAnother}
                className={cn(BTN_SECONDARY, "mt-3")}
              >
                {t("card.chooseAnother")}
              </button>
            </div>
          ) : null}

          {p.me ? (
            <>
              {p.me.isPremium ? (
                <BrandWorkList
                  me={p.me}
                  lowTier={p.lowTier}
                  onPick={(collab) => pick("brand", collab)}
                  onSeeAll={() => p.onLeave("/collaborations")}
                />
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <Tile
                  label={t("launcher.record.a11y")}
                  icon={
                    <Video className="h-[22px] w-[22px]" strokeWidth={1.75} aria-hidden="true" />
                  }
                  title={t("launcher.record.title")}
                  sub={t("launcher.record.sub")}
                  lowTier={p.lowTier}
                  onTap={() => pick("record")}
                />
                <Tile
                  label={t("launcher.photo.a11y")}
                  icon={
                    <Camera className="h-[22px] w-[22px]" strokeWidth={1.75} aria-hidden="true" />
                  }
                  title={t("launcher.photo.title")}
                  sub={t("launcher.photo.sub")}
                  lowTier={p.lowTier}
                  onTap={() => pick("photo")}
                />
              </div>
              {p.state.deniedHint ? (
                <p className="mt-3 flex gap-2 text-[13px] leading-[18px] text-muted-foreground">
                  <Info className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{t("hint.camera")}</span>
                </p>
              ) : null}
              <button
                type="button"
                aria-label={t("launcher.upload.a11y")}
                onPointerDown={(e) => ripple(e, p.lowTier)}
                onClick={() => pick("upload")}
                className={cn(
                  PRESS,
                  FOCUS,
                  "group relative mt-3 flex h-[104px] w-full items-center gap-4 overflow-hidden rounded-2xl bg-surface-elevated px-5 text-left ring-1 ring-inset ring-hairline [background-image:var(--orange-leak)]",
                )}
              >
                <span aria-hidden="true" className={STATE_LAYER} />
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-primary text-background">
                  <ImagePlus className="h-6 w-6" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block font-display text-[18px] font-bold leading-6">
                    {t("launcher.upload.title")}
                  </span>
                  <span className="block text-[13px] leading-[18px] text-muted-foreground">
                    {t("launcher.upload.sub")}
                  </span>
                </span>
              </button>
            </>
          ) : (
            <div className="rounded-2xl bg-surface-elevated p-5">
              <p className="font-display text-[20px] font-bold leading-[26px]">
                {t("launcher.signedOut.title")}
              </p>
              <p className="mt-2 text-[15px] leading-[22px] text-muted-foreground">
                {t("launcher.signedOut.body")}
              </p>
              <button
                type="button"
                onClick={() => p.onLeave("/auth")}
                className={cn(BTN_GRADIENT, "mt-5 min-h-14")}
              >
                {t("launcher.signedOut.cta")}
              </button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

/** Record and Take photo: a 112 px tile with its icon at the top and the words at the bottom. */
function Tile(p: {
  label: string;
  icon: ReactNode;
  title: string;
  sub: string;
  lowTier: boolean;
  onTap: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={p.label}
      onPointerDown={(e) => ripple(e, p.lowTier)}
      onClick={p.onTap}
      className={cn(
        PRESS,
        FOCUS,
        "group relative flex h-[112px] flex-col justify-between overflow-hidden rounded-2xl bg-surface-elevated p-4 text-left ring-1 ring-inset ring-hairline",
      )}
    >
      <span aria-hidden="true" className={STATE_LAYER} />
      <span className={cn(ICON_TILE, "bg-primary/14 text-primary")}>{p.icon}</span>
      <span className="min-w-0">
        <span className="block truncate font-display text-[17px] font-semibold leading-[22px]">
          {p.title}
        </span>
        <span className="block truncate text-[13px] leading-[18px] text-muted-foreground">
          {p.sub}
        </span>
      </span>
    </button>
  );
}
