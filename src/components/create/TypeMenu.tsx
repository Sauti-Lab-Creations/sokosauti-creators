import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { typeOptions } from "@/lib/create/inferType";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { formatDuration, t } from "./copy";
import { LOW_TIER_MS, STATE_LAYER, usePresence } from "./composerHooks";
import type { Draft, PostKind } from "./types";

/** Where a menu hangs from: its anchor's box on screen. */
export type MenuAnchor = { left: number; top: number; bottom: number; width: number };

/** One menu row: a title, a subtitle, and whether it is the current choice. */
export type MenuItem = {
  key: string;
  title: string;
  sub?: string;
  checked?: boolean;
  disabled?: boolean;
  /** A plain action after the divider (not a choice). */
  action?: boolean;
  onSelect: () => void;
};

/** The menu keeps this far from every edge of the screen. */
const EDGE = 16;

/**
 * Where a menu of `width` × `height` goes under (or over) its anchor on a vw × vh screen
 * (create-v3 1.4 item 4): left clamped 16 px inside the screen; below the anchor unless it would
 * end within 16 px of the bottom and there is more room above, where it opens upwards; never
 * taller than the room it has (it scrolls inside).
 */
export function menuPlacement(
  anchor: MenuAnchor | null,
  width: number,
  height: number,
  vw: number,
  vh: number,
): { left: number; top: number; maxHeight: number; above: boolean } {
  if (!anchor) return { left: EDGE, top: 64, maxHeight: Math.max(0, vh - 64 - EDGE), above: false };
  const left = Math.max(EDGE, Math.min(anchor.left, vw - width - EDGE));
  const below = anchor.bottom + 4;
  const roomBelow = vh - below - EDGE;
  const roomAbove = anchor.top - 4 - EDGE;
  if (height > roomBelow && roomAbove > roomBelow) {
    const h = Math.min(height, roomAbove);
    return { left, top: anchor.top - 4 - h, maxHeight: roomAbove, above: true };
  }
  return { left, top: below, maxHeight: Math.max(0, roomBelow), above: false };
}

/**
 * A Material 3 menu (spec S6 and S7): #1E1A16, radius 16, items at least 56 tall, scaling from its
 * anchor 0.8 to 1 with a fade over 150 ms. `role="menu"` with `menuitemradio` rows; arrows move
 * between rows, Escape and a tap on the transparent scrim close it. Focus starts on the checked
 * row. It stays inside the screen (menuPlacement), opening upwards near the bottom.
 */
export function M3Menu({
  open,
  label,
  anchor,
  width,
  items,
  lowTier,
  onClose,
}: {
  open: boolean;
  label: string;
  anchor: MenuAnchor | null;
  width: number;
  items: MenuItem[];
  lowTier: boolean;
  onClose: () => void;
}) {
  const { mounted, shown } = usePresence(open, lowTier ? LOW_TIER_MS : 150);
  const rows = useRef<Array<HTMLButtonElement | null>>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  // The menu's own height, measured once it is laid out, decides whether it opens upwards.
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!mounted) return;
    const el = menuRef.current;
    if (el) setHeight(el.scrollHeight);
  }, [mounted, items.length]);
  const start = useRef(0);
  start.current = Math.max(
    0,
    items.findIndex((i) => i.checked),
  );

  // Focus moves to the checked row once per opening, and back to the anchor after.
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => rows.current[start.current]?.focus());
    return () => {
      cancelAnimationFrame(raf);
      prev?.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!mounted) return null;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "Tab") {
      onClose();
      return;
    }
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const live = rows.current.filter((r): r is HTMLButtonElement => !!r);
    const at = live.indexOf(document.activeElement as HTMLButtonElement);
    live[(at + step + live.length) % live.length]?.focus();
  };

  const place = menuPlacement(anchor, width, height, window.innerWidth, window.innerHeight);
  const motion = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-[opacity,transform,translate,scale] duration-150 ease-standard";
  const firstAction = items.findIndex((i) => i.action);
  return (
    <>
      <div
        aria-hidden
        className="fixed inset-0 z-[78]"
        onClick={() => {
          if (open) onClose();
        }}
      />
      <div
        ref={menuRef}
        role="menu"
        aria-label={label}
        onKeyDown={onKey}
        className={cn(
          "fixed z-[79] overflow-y-auto overscroll-contain rounded-lg bg-surface-elevated py-2 shadow-[0_8px_24px_rgb(0_0_0/0.5)] ring-1 ring-white/10 motion-reduce:transition-none",
          place.above ? "origin-bottom-left" : "origin-top-left",
          motion,
          shown ? "scale-100 opacity-100" : cn("opacity-0", !lowTier && "scale-[0.8]"),
        )}
        style={{ left: place.left, top: place.top, width, maxHeight: place.maxHeight }}
      >
        {items.flatMap((item, i) => [
          ...(i === firstAction && i > 0
            ? [<div key="divider" aria-hidden className="my-2 h-px bg-hairline" />]
            : []),
          <button
            key={item.key}
            ref={(el) => {
              rows.current[i] = el;
            }}
            type="button"
            role={item.action ? "menuitem" : "menuitemradio"}
            aria-checked={item.action ? undefined : !!item.checked}
            aria-disabled={item.disabled || undefined}
            tabIndex={-1}
            onClick={() => {
              if (item.disabled) return;
              item.onSelect();
            }}
            className={cn(
              "relative flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left outline-none hover:bg-white/[0.04] focus-visible:bg-white/[0.08]",
              STATE_LAYER,
              FOCUS,
            )}
          >
            <span className="min-w-0 flex-1">
              {/* Only the title dims: the reason under a disabled kind stays readable (4.5:1). */}
              <span
                className={cn(
                  "block text-[15px] font-semibold leading-5",
                  item.disabled && "opacity-[0.38]",
                )}
              >
                {item.title}
              </span>
              {item.sub && (
                <span className="block text-[13px] leading-[18px] text-muted-foreground">
                  {item.sub}
                </span>
              )}
            </span>
            {item.checked && <Check className="h-[18px] w-[18px] shrink-0" aria-hidden />}
          </button>,
        ])}
      </div>
    </>
  );
}

/**
 * The type menu (spec S6), under the title: Reel and Video for a video (Reel greyed out past 90 s),
 * Photo for photos, only the kinds a booking allows, then "Choose different media". `tick` on a
 * choice; the title crossfades.
 */
export function TypeMenu({
  open,
  draft,
  anchor,
  lowTier,
  onPick,
  onReplace,
  onClose,
}: {
  open: boolean;
  draft: Draft;
  anchor: MenuAnchor | null;
  lowTier: boolean;
  onPick: (kind: PostKind) => void;
  /** Opens the same kind of picker for different media (inside the tap). */
  onReplace: () => void;
  onClose: () => void;
}) {
  const first = draft.media[0];
  const duration = first?.type === "video" ? first.duration : null;
  const options = typeOptions({
    media: first?.type === "video" ? "video" : "photos",
    duration,
    collab: draft.collab,
  });
  const items: MenuItem[] = options.map((o) => ({
    key: o.kind,
    title:
      o.kind === "Reel" ? t("type.reel") : o.kind === "Video" ? t("type.video") : t("type.photo"),
    sub: !o.enabled
      ? t("type.reel.disabled", { duration: formatDuration(duration ?? 0) })
      : o.kind === "Reel"
        ? t("type.reel.sub")
        : o.kind === "Video"
          ? t("type.video.sub")
          : t("type.photo.sub"),
    checked: o.kind === draft.kind,
    disabled: !o.enabled,
    onSelect: () => {
      haptic("tick");
      onPick(o.kind);
    },
  }));
  items.push({ key: "replace", title: t("type.replace"), action: true, onSelect: onReplace });
  return (
    <M3Menu
      open={open}
      label={t("type.menu.a11y")}
      anchor={anchor}
      width={280}
      items={items}
      lowTier={lowTier}
      onClose={onClose}
    />
  );
}
