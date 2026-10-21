// Shared class names for the Collabs screen: one place for focus rings, press
// feedback, buttons, cards and status tones, so every surface reads the same.
import type { Tone } from "@/lib/collab/stage";

export const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export const PRESS =
  "transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100";

export const BTN_PRIMARY = `inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-5 text-[15px] font-bold text-primary-foreground disabled:opacity-50 ${PRESS} ${FOCUS}`;

/** The one gradient button a screen may carry. */
export const BTN_GRADIENT = BTN_PRIMARY.replace("bg-primary", "bg-gradient-primary shadow-glow");

export const BTN_SECONDARY = `inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-surface-elevated px-4 text-[15px] font-semibold text-foreground ring-1 ring-inset ring-border/60 disabled:opacity-50 ${PRESS} ${FOCUS}`;

export const BTN_QUIET = `inline-flex min-h-11 items-center justify-center gap-1 rounded-2xl px-3 text-[15px] font-semibold text-primary ${FOCUS}`;

/** Built from BTN_SECONDARY with its colours swapped, so the red text is the only text colour. */
export const BTN_DANGER = BTN_SECONDARY.replace("text-foreground", "text-destructive").replace(
  "ring-border/60",
  "ring-destructive/40",
);

/** A navigational text link: label plus a chevron. Pair it with a ChevronRight icon. */
export const LINK_QUIET = `inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-xl text-[15px] font-semibold text-primary ${FOCUS}`;

/** The selected segment of a segmented control: an elevated neutral pill, never white. */
export const SEGMENT_ON = "bg-[oklch(0.32_0.01_60)] text-foreground shadow-sm ring-1 ring-white/10";

/** The 40px icon tile a section header leads with (as Settings' SectionCard). */
export const ICON_TILE =
  "grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-surface-elevated text-foreground/80";

export const ICON_BTN = `grid h-11 w-11 shrink-0 place-items-center rounded-full bg-surface text-foreground ring-1 ring-inset ring-border/60 ${PRESS} ${FOCUS}`;

export const CARD =
  "relative rounded-3xl bg-surface p-4 shadow-card ring-1 ring-inset ring-border/60";

export const SECTION =
  "relative rounded-3xl bg-surface p-5 shadow-card ring-1 ring-inset ring-border/60";

export const GROUP =
  "overflow-hidden rounded-3xl bg-surface ring-1 ring-inset ring-border/60 divide-y divide-border/60";

export const EYEBROW = "text-[12px] font-bold uppercase tracking-[0.12em] text-muted-foreground";

export const DOT = "h-2 w-2 shrink-0 rounded-full";

/** [dot background, text colour] per tone. Status is always a dot plus words. */
export const TONE: Record<Tone, [string, string]> = {
  accent: ["bg-primary", "text-primary"],
  success: ["bg-success", "text-success"],
  warning: ["bg-warning", "text-warning"],
  danger: ["bg-destructive", "text-destructive"],
  neutral: ["bg-foreground/70", "text-foreground"],
  muted: ["bg-muted-foreground/60", "text-muted-foreground"],
};

export const SKELETON = "rounded-xl bg-surface-elevated motion-safe:animate-pulse";
