import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Crop, Eye, Image as ImageIcon, SunMedium, Wand2 } from "lucide-react";
import { lightChanged, lookById } from "@/lib/create/looks";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { STATE_LAYER } from "./composerHooks";
import { t } from "./copy";
import { PHOTO_LOOKS } from "./flags";
import type { Draft, EditTab, PickedPhoto } from "./types";

type Tool = {
  key: string;
  label: string;
  /** The spoken name: "Looks: Jua", "Light, changed". */
  a11y: string;
  icon: ReactNode;
  changed?: boolean;
  /** Shown at 38 % and announced as unavailable; a tap explains why (a GIF on the stage). */
  disabled?: boolean;
  onPress: () => void;
};

const ICON = "h-6 w-6";

/**
 * The tools row under the stage (create-v3 5.2, EDIT_TOOLS): Looks, Light, Crop and Preview for
 * photos; Cover and Preview for a video (Trim and Sound arrive in v3b). A tool with a change shows
 * a dot and says so. With a GIF on the stage the photo tools are unavailable: a tap explains why.
 * Arrow keys move between the buttons (one tab stop).
 */
export function ToolsRow({
  draft,
  slide,
  coverUrl,
  onTool,
  onCover,
  onPreview,
  onGif,
}: {
  draft: Draft;
  /** The photo on the stage. */
  slide: number;
  /** The chosen cover (video), shown in the Cover button. */
  coverUrl: string | null;
  onTool: (tab: EditTab) => void;
  onCover: () => void;
  onPreview: () => void;
  /** A photo tool tapped with a GIF on the stage: the snackbar says why. */
  onGif: () => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const first = draft.media[0];
  if (!first) return null;

  const preview: Tool = {
    key: "preview",
    label: t("tools.preview"),
    a11y: t("tools.preview"),
    icon: <Eye className={ICON} strokeWidth={1.75} aria-hidden />,
    onPress: onPreview,
  };

  let tools: Tool[];
  if (first.type === "video") {
    // A phone that can't show the video has no cover to choose and nothing to preview.
    if (!first.previewable) return null;
    tools = [
      {
        key: "cover",
        label: t("tools.cover"),
        a11y: t("tools.cover"),
        icon: coverUrl ? (
          <img
            src={coverUrl}
            alt=""
            className="h-[30px] w-6 rounded-[6px] object-cover outline outline-1 -outline-offset-1 outline-white/20"
          />
        ) : (
          <ImageIcon className={ICON} strokeWidth={1.75} aria-hidden />
        ),
        onPress: onCover,
      },
      preview,
    ];
  } else {
    const photos = draft.media.filter((m): m is PickedPhoto => m.type === "photo");
    const gif = !!photos[Math.min(slide, photos.length - 1)]?.gif;
    const edit = draft.edit;
    const look = edit && edit.look !== "original" && edit.strength > 0 ? lookById(edit.look) : null;
    const lit = !!edit && lightChanged(edit.light);
    const cropped = photos.some((p) => !p.gif && (!!draft.crops[p.key] || !!p.rotation));
    const press = (tab: EditTab) => () => (gif ? onGif() : onTool(tab));
    const said = (name: string, changed: boolean) =>
      changed ? t("tools.changed.a11y", { tool: name }) : name;
    tools = [
      ...(PHOTO_LOOKS
        ? [
            {
              key: "looks",
              label: look ? look.name : t("tools.looks"),
              a11y: look ? t("tools.look.a11y", { name: look.name }) : t("tools.looks"),
              icon: <Wand2 className={ICON} strokeWidth={1.75} aria-hidden />,
              changed: !!look,
              disabled: gif,
              onPress: press("looks"),
            },
            {
              key: "light",
              label: t("tools.light"),
              a11y: said(t("tools.light"), lit),
              icon: <SunMedium className={ICON} strokeWidth={1.75} aria-hidden />,
              changed: lit,
              disabled: gif,
              onPress: press("light"),
            },
          ]
        : []),
      {
        key: "crop",
        label: t("tools.crop"),
        a11y: said(t("tools.crop"), cropped),
        icon: <Crop className={ICON} strokeWidth={1.75} aria-hidden />,
        changed: cropped,
        disabled: gif,
        onPress: press("crop"),
      },
      preview,
    ];
  }

  // Roving tab index: the row is one stop, arrows move inside it.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(e.key)) return;
    const buttons = [...(rowRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? buttons.length - 1
          : (at + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons.forEach((b, i) => (b.tabIndex = i === next ? 0 : -1));
    buttons[next]?.focus();
  };

  return (
    <div
      ref={rowRef}
      role="toolbar"
      aria-label={t("tools.a11y")}
      onKeyDown={onKeyDown}
      className="flex gap-2 px-4"
    >
      {tools.map((tool, i) => (
        <button
          key={tool.key}
          type="button"
          tabIndex={i === 0 ? 0 : -1}
          aria-label={tool.a11y}
          aria-disabled={tool.disabled || undefined}
          onClick={tool.onPress}
          className={cn(
            "relative flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-foreground/90 min-[380px]:min-w-16",
            tool.disabled && "opacity-[0.38]",
            STATE_LAYER,
            FOCUS,
          )}
        >
          <span className="relative grid h-[30px] place-items-center">
            {tool.icon}
            {tool.changed && (
              <span
                aria-hidden
                className="absolute -right-1 top-0.5 h-1.5 w-1.5 rounded-full bg-primary"
              />
            )}
          </span>
          <span className="max-w-[72px] truncate text-[12px] font-semibold leading-4">
            {tool.label}
          </span>
        </button>
      ))}
    </div>
  );
}
