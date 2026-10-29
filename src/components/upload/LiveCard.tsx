// The Live card (spec S16-b): when a post goes live while home's posting row isn't on screen, the
// pill's ring completes, the check draws in, the phone buzzes `success`, and the pill crossfades
// into a card at the same anchor that says where the post is, with View (or Send again when the
// brand didn't get it). One sheen crosses it; it stays 5 s or until tapped. On the low tier it
// simply fades in and out.
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { FOCUS } from "@/components/collab/ui";
import { haptic } from "@/lib/android/haptics";
import { liveCard, type LiveTarget } from "@/lib/upload/labels";
import { uploadActions } from "@/lib/upload/manager";
import type { Job } from "@/lib/upload/uploadMachine";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { LiveCheck, ProgressRing, Thumb } from "./parts";
import {
  CHECK_MS,
  CROSSFADE_MS,
  GLOW_MS,
  LIVE_CARD_EXIT_MS,
  LIVE_CARD_MS,
  LOW_FADE_MS,
  PILL_ANCHOR,
  SHEEN_MS,
} from "./uploadUi";

export type LiveCardProps = {
  /** The job that just went live (or live but not sent to the brand). */
  job: Job;
  /** Low device tier: a fade instead of the sheen and motion. */
  lowTier: boolean;
  /** The card left (after 5 s, a tap, or View). */
  onDone(): void;
};

/** The ring finishes its last few percent in this long before the check draws. */
const RING_MS = 300;

type Phase = "ring" | "card" | "out";

export function LiveCard({ job, lowTier, onDone }: LiveCardProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const card = liveCard(job);
  const success = job.status === "live";
  // The full sequence is for a post that went live; a post the brand didn't get just shows.
  const animated = !lowTier && success;
  const [phase, setPhase] = useState<Phase>(animated ? "ring" : "card");
  const [ringDone, setRingDone] = useState(false);
  const [checkOn, setCheckOn] = useState(false);
  const [cardIn, setCardIn] = useState(false);
  const [pillMounted, setPillMounted] = useState(animated);
  const sheen = useRef<HTMLSpanElement>(null);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  // The ring completes, then the check draws, then `success` and the card.
  useEffect(() => {
    if (!animated) {
      if (success) haptic("success");
      return;
    }
    const frame = requestAnimationFrame(() => setRingDone(true));
    const check = setTimeout(() => setCheckOn(true), RING_MS);
    const show = setTimeout(() => {
      haptic("success");
      setPhase("card");
    }, RING_MS + CHECK_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(check);
      clearTimeout(show);
    };
  }, [animated, success]);

  // The card fades in over the pill, which then leaves; it stays 5 s, then exits.
  useEffect(() => {
    if (phase === "ring") return;
    if (phase === "out") {
      const leave = setTimeout(() => done.current(), lowTier ? LOW_FADE_MS : LIVE_CARD_EXIT_MS);
      return () => clearTimeout(leave);
    }
    const frame = requestAnimationFrame(() => setCardIn(true));
    const unmountPill = setTimeout(() => setPillMounted(false), CROSSFADE_MS);
    const stay = setTimeout(() => setPhase("out"), LIVE_CARD_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(unmountPill);
      clearTimeout(stay);
    };
  }, [phase, lowTier]);

  // One sheen crosses the card (never on the low tier).
  useEffect(() => {
    const el = sheen.current;
    if (!cardIn || !animated || !el || typeof el.animate !== "function") return;
    const run = el.animate(
      [{ transform: "translateX(-100%)" }, { transform: "translateX(250%)" }],
      {
        duration: SHEEN_MS,
        easing: "ease-in-out",
        fill: "forwards",
      },
    );
    return () => run.cancel();
  }, [cardIn, animated]);

  const go = (to: LiveTarget) => {
    setPhase("out");
    if (to.to === "/videos") {
      void navigate({ to: "/videos", search: { p: to.postId } });
    } else if (to.to === "/collaborations") {
      void navigate({ to: "/collaborations" });
    } else if (pathname === "/") {
      window.scrollTo({ top: 0, behavior: lowTier ? "auto" : "smooth" });
    } else {
      void navigate({ to: "/" }).then(() => window.scrollTo({ top: 0 }));
    }
  };

  const fade = lowTier ? LOW_FADE_MS : CROSSFADE_MS;
  const leaving = phase === "out";
  // On home the + button sits at the right of the anchor: the card stops short of it.
  const width =
    pathname === "/" ? "min(calc(100vw - 100px), 358px)" : "min(calc(100vw - 32px), 358px)";

  return (
    <div className="fixed z-[45]" style={PILL_ANCHOR}>
      {pillMounted && (
        <div
          aria-hidden
          className="absolute bottom-0 left-0 flex h-12 max-w-[min(calc(100vw-100px),380px)] items-center gap-2.5 whitespace-nowrap rounded-full bg-popover/96 pl-1 pr-4 shadow-card ring-1 ring-white/8"
          style={{
            opacity: phase === "ring" ? 1 : 0,
            transition: `opacity ${CROSSFADE_MS}ms linear`,
          }}
        >
          <ProgressRing pct={ringDone ? 100 : 96} look="progress">
            <Thumb url={job.thumbUrl} kind={job.kind} className="h-9 w-9 rounded-full" />
          </ProgressRing>
          {checkOn && <LiveCheck draw />}
          <span className="truncate text-sm font-semibold leading-5">{card.title}</span>
        </div>
      )}
      {phase !== "ring" && (
        <div
          role="status"
          onClick={() => setPhase("out")}
          className="absolute bottom-0 left-0 flex min-h-16 items-center gap-3 overflow-hidden rounded-xl bg-popover py-2.5 pl-2.5 pr-1.5 shadow-card ring-1 ring-white/8"
          style={{
            width,
            opacity: cardIn && !leaving ? 1 : 0,
            transform: leaving && !lowTier ? "translateY(16px)" : "none",
            transition: leaving
              ? `opacity ${fade}ms linear, transform ${fade}ms cubic-bezier(0.3, 0, 0.8, 0.15)`
              : `opacity ${fade}ms linear`,
          }}
        >
          {success && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-primary/30"
              style={{
                opacity: cardIn ? 0 : 1,
                transition: `opacity ${lowTier ? LOW_FADE_MS : GLOW_MS}ms cubic-bezier(0.2, 0, 0, 1)`,
              }}
            />
          )}
          {animated && (
            <span
              ref={sheen}
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-0 w-2/5 bg-gradient-to-r from-transparent via-white/10 to-transparent"
              style={{ transform: "translateX(-100%)" }}
            />
          )}
          <Thumb url={job.thumbUrl} kind={job.kind} className="h-11 w-11 rounded-sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-[15px] font-bold leading-5">{card.title}</p>
            <p className="line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">
              {card.sub}
            </p>
          </div>
          {card.sendAgain ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                uploadActions.sendAgain(job.id);
                setPhase("out");
              }}
              className={cn(
                "relative inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-[15px] font-semibold text-primary",
                FOCUS,
              )}
            >
              {t("live.sendAgain")}
            </button>
          ) : card.view ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (card.view) go(card.view);
              }}
              className={cn(
                "relative inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-[15px] font-semibold text-primary",
                FOCUS,
              )}
            >
              {t("live.view")}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
