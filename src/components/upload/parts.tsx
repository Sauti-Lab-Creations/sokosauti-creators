// Small pieces the posting row, pill, tray, Live card and JustPosted share: the post thumbnail, the
// progress ring and bar, and the check that draws in when a post goes live (spec S13 to S16).
import { Clapperboard, Image as ImageIcon, Video } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { PostKind } from "@/components/create/types";
import { UPLOAD_TARGET_ATTR, type UploadTarget } from "@/lib/upload/flight";
import { cn } from "@/lib/utils";
import { CHECK_MS, FILL, type BarTone } from "./uploadUi";

/**
 * The post's thumbnail: the job's local object URL, or the kind's icon when there is none (a job
 * restored after the app was closed) or it was already let go. `target` marks it for the handoff
 * flight (src/lib/upload/flight.ts).
 */
export function Thumb({
  url,
  filter,
  kind,
  className,
  target,
}: {
  url: string | null;
  /** The post's look as a CSS filter, until the baked cover replaces the picked photo. */
  filter?: string;
  kind: PostKind;
  className?: string;
  target?: UploadTarget;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const Icon = kind === "Photo" ? ImageIcon : kind === "Reel" ? Clapperboard : Video;
  const marker = target ? { [UPLOAD_TARGET_ATTR]: target } : {};
  return (
    <span
      {...marker}
      aria-hidden
      className={cn("relative block shrink-0 overflow-hidden bg-surface-elevated", className)}
    >
      {url && broken !== url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          onError={() => setBroken(url)}
          className="h-full w-full object-cover"
          style={filter ? { filter } : undefined}
        />
      ) : (
        <span className="grid h-full w-full place-items-center text-muted-foreground">
          <Icon className="h-4 w-4" />
        </span>
      )}
    </span>
  );
}

/** How the pill's ring is drawn (labels.ts `RingState`). */
export type RingLook = "spin" | "progress" | "paused" | "warning" | "error" | "done";

/**
 * The pill's 40 px ring around its 36 px thumbnail (S14): a 2.5 px gradient stroke on a white/12
 * track, moving 300 ms linear per update; a quarter arc turning every 1.2 s while the progress is
 * unknown.
 */
export function ProgressRing({
  pct,
  look,
  children,
}: {
  pct: number;
  look: RingLook;
  children: React.ReactNode;
}) {
  const gradient = `ring-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const spin = look === "spin";
  const shown = spin ? 25 : look === "done" ? 100 : Math.max(0, Math.min(100, pct));
  const stroke =
    look === "warning"
      ? "var(--warning)"
      : look === "error"
        ? "var(--destructive)"
        : look === "paused"
          ? "rgb(255 255 255 / 0.4)"
          : `url(#${gradient})`;
  return (
    <span className="relative grid h-10 w-10 shrink-0 place-items-center">
      <svg
        viewBox="0 0 40 40"
        aria-hidden
        className={cn(
          "absolute inset-0 h-10 w-10",
          spin && "animate-spin [animation-duration:1.2s] motion-reduce:animate-none",
        )}
      >
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#FF8C2D" />
            <stop offset="1" stopColor="#E94024" />
          </linearGradient>
        </defs>
        <g transform="rotate(-90 20 20)">
          <circle
            cx="20"
            cy="20"
            r="18.75"
            fill="none"
            strokeWidth="2.5"
            stroke="rgb(255 255 255 / 0.12)"
          />
          <circle
            cx="20"
            cy="20"
            r="18.75"
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray="100"
            strokeDashoffset={100 - shown}
            stroke={stroke}
            className="transition-[stroke-dashoffset] duration-300 ease-linear motion-reduce:transition-none"
          />
        </g>
      </svg>
      {children}
    </span>
  );
}

/** The success check (CheckCircle2 in #3FC168) that draws in over 240 ms when `draw` is set. */
export function LiveCheck({ draw, className }: { draw: boolean; className?: string }) {
  const [drawn, setDrawn] = useState(!draw);
  useEffect(() => {
    if (!draw) return;
    const frame = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(frame);
  }, [draw]);
  const style = {
    strokeDasharray: 1,
    strokeDashoffset: drawn ? 0 : 1,
    transition: `stroke-dashoffset ${CHECK_MS}ms cubic-bezier(0.2, 0, 0, 1)`,
  };
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("h-5 w-5 shrink-0 text-success", className)}
    >
      <circle cx="12" cy="12" r="10" pathLength={1} style={style} />
      <path d="m9 12 2 2 4-4" pathLength={1} style={style} />
    </svg>
  );
}

/** A progress fill: `scaleX(value)` from the left, 300 ms linear per update (transform only). */
export function BarFill({ value, tone }: { value: number; tone: BarTone }) {
  return (
    <span
      className={cn(
        "block h-full w-full origin-left transition-transform duration-300 ease-linear motion-reduce:transition-none",
        FILL[tone],
      )}
      style={{ transform: `scaleX(${Math.max(0, Math.min(1, value))})` }}
    />
  );
}
