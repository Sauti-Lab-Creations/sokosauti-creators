// Post options (create-v3 3.2): the creator's own post's sheet, from "⋯" on Home, the post sheet
// and Videos, or a long press on a profile tile. Share, Copy link, Edit caption (v3b, behind
// CAPTION_EDIT), Open in Collabs for a booked post, and Delete, which opens the Delete sheet once
// this one has left. It never offers anything for sale, in the Android app or on the web.
import { useId, useRef } from "react";
import { Handshake, Link2, Pencil, Play, Share2, Trash2, type LucideIcon } from "lucide-react";
import { STATE_LAYER } from "@/components/create/composerHooks";
import { CAPTION_EDIT } from "@/components/create/flags";
import { useBackToClose } from "@/components/collab/useBackToClose";
import { ComposerModal } from "@/components/m3/Modal";
import { thumb } from "@/lib/media/thumb";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { optionRows, optionsHeader, type OptionRowId, type PostTarget } from "./postOptions";
import { usePostManage } from "./usePostActions";

/** A row's focus ring, inside the sheet's edges. */
const ROW_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

const ICONS: Record<OptionRowId, LucideIcon> = {
  share: Share2,
  copy: Link2,
  editCaption: Pencil,
  collabs: Handshake,
  delete: Trash2,
};

/** A video file can't be drawn by <img>: a still Play mark stands in. */
const VIDEO_FILE = /\.(mp4|m4v|mov|webm)(\?|$)/i;

/** The post's cover, small (Post options' 40×50, the Delete sheet's 48×60). */
export function PostThumb({ url, className }: { url: string; className: string }) {
  if (!url || VIDEO_FILE.test(url)) {
    return (
      <span aria-hidden className={cn("grid shrink-0 place-items-center bg-surface", className)}>
        <Play className="h-4 w-4 fill-current text-muted-foreground" />
      </span>
    );
  }
  return (
    <img
      src={thumb(url, 120)}
      alt=""
      draggable={false}
      className={cn("shrink-0 bg-surface object-cover object-center", className)}
    />
  );
}

export function PostOptionsSheet({
  open,
  target,
  lowTier,
  onClose,
  onAction,
}: {
  open: boolean;
  target: PostTarget;
  lowTier: boolean;
  onClose: () => void;
  onAction: (row: OptionRowId, bookingId: string | null) => void;
}) {
  const titleId = useId();
  const lineId = useId();
  const firstRef = useRef<HTMLButtonElement>(null);
  useBackToClose(open, onClose);

  const { info } = usePostManage(target, open);
  const booking = target.booking !== undefined ? target.booking : info?.booking;
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const rows = optionRows({ booking, online, captionEdit: CAPTION_EDIT });
  const header = optionsHeader(target, booking);
  const upper = rows.filter((r) => r.id !== "delete");
  const del = rows.find((r) => r.id === "delete")!;

  const row = (r: (typeof rows)[number], first: boolean) => {
    const Icon = ICONS[r.id];
    return (
      <button
        key={r.id}
        ref={first ? firstRef : undefined}
        type="button"
        aria-disabled={r.disabled || undefined}
        onClick={() => {
          if (!r.disabled) onAction(r.id, booking?.bookingId ?? null);
        }}
        className={cn(
          "relative flex min-h-14 w-full items-center gap-4 px-6 py-2 text-left",
          r.id === "delete" ? "text-destructive" : "text-foreground",
          STATE_LAYER,
          ROW_FOCUS,
        )}
      >
        {/* Only the icon and the label dim: the reason under a disabled row ("Locked while…",
            "You're offline") stays readable (4.5:1), as the type menu's does. */}
        <Icon className={cn("h-6 w-6 shrink-0", r.disabled && "opacity-60")} aria-hidden />
        <span className="min-w-0">
          <span className={cn("block text-[16px] leading-6", r.disabled && "opacity-60")}>
            {r.label}
          </span>
          {r.subtitle && (
            <span className="block text-[12px] leading-4 text-muted-foreground">{r.subtitle}</span>
          )}
        </span>
      </button>
    );
  };

  return (
    <ComposerModal
      open={open}
      lowTier={lowTier}
      enterMs={300}
      exitMs={200}
      role="dialog"
      layer="post"
      labelledBy={titleId}
      describedBy={lineId}
      initialFocus={firstRef}
      onScrim={onClose}
      className="inset-x-0 bottom-0 mx-auto w-full max-w-[480px] rounded-t-[28px] bg-popover pb-[max(16px,env(safe-area-inset-bottom))] shadow-[var(--highlight-top)]"
      closedClass="translate-y-full"
    >
      <button
        type="button"
        aria-label={t("options.close.a11y")}
        onClick={onClose}
        className={cn("flex h-12 w-full items-center justify-center rounded-t-[28px]", ROW_FOCUS)}
      >
        <span aria-hidden className="h-1 w-8 rounded-full bg-foreground/30" />
      </button>
      <div className="flex items-center gap-3 px-6 pb-3 pt-1">
        <PostThumb url={target.coverUrl} className="h-[50px] w-10 rounded-lg" />
        <div className="min-w-0">
          <p id={titleId} className="truncate text-[15px] font-semibold leading-5">
            {header.line1}
          </p>
          <p id={lineId} className="truncate text-[13px] leading-[18px] text-muted-foreground">
            {header.line2}
          </p>
        </div>
      </div>
      <div className="pb-1">
        {upper.map((r, i) => row(r, i === 0))}
        <div aria-hidden className="mx-6 my-1 border-t border-white/[0.06]" />
        {row(del, false)}
      </div>
    </ComposerModal>
  );
}
