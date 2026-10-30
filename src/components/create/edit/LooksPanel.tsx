import { useEffect, useRef, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { LOOKS, NO_LIGHT } from "@/lib/create/looks";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { t } from "@/components/create/copy";
import { stripThumbHeight } from "@/components/create/composerLogic";
import { STATE_LAYER } from "@/components/create/composerHooks";
import { SlideImage } from "@/components/create/MediaStage";
import type { Draft, LookEdit, LookId, PickedPhoto } from "@/components/create/types";
import { EditSlider } from "./EditSlider";
import { lookHint, lookName } from "./editLabels";

/**
 * The Looks tab (create-v3 5.4, at most 168 px): nine tiles, each the current photo at R with that
 * look at 100 % (CSS over the one preview, so one decode serves all nine), then Strength for any
 * look but Original. The look applies to every photo of the post.
 */
export function LooksPanel({
  photo,
  draft,
  ratio,
  edit,
  photos,
  onLook,
  onStrength,
  onStrengthCommit,
}: {
  photo: PickedPhoto;
  draft: Pick<Draft, "aspect" | "crops">;
  ratio: number;
  /** The look shown (the draft's, or a strength being dragged). */
  edit: LookEdit;
  /** Photos the look applies to (GIFs left out). */
  photos: number;
  onLook: (id: LookId) => void;
  onStrength: (n: number) => void;
  onStrengthCommit: (n: number) => void;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const thumbH = stripThumbHeight(ratio);

  // The chosen look is in view when the tab opens (Kivuli sits past the screen's edge).
  useEffect(() => {
    const group = groupRef.current;
    const tile = group?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!group || !tile) return;
    group.scrollLeft = Math.max(0, tile.offsetLeft - (group.clientWidth - tile.offsetWidth) / 2);
    // Only on open: after a tap the row stays where the finger left it.
  }, []);

  const choose = (id: LookId) => {
    if (id === edit.look) return;
    haptic("tick");
    onLook(id);
  };

  // A radio group: arrows move the choice (and focus) along the row.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const at = LOOKS.findIndex((l) => l.id === edit.look);
    const next = LOOKS[(at + step + LOOKS.length) % LOOKS.length];
    choose(next.id);
    requestAnimationFrame(() =>
      groupRef.current?.querySelector<HTMLElement>(`[data-look="${next.id}"]`)?.focus(),
    );
  };

  return (
    <div>
      <div
        ref={groupRef}
        role="radiogroup"
        aria-label={t("looks.a11y")}
        onKeyDown={onKeyDown}
        className="scrollbar-hide flex h-[104px] gap-2 overflow-x-auto px-4 pt-0.5"
      >
        {LOOKS.map((look) => {
          const on = look.id === edit.look;
          return (
            <button
              key={look.id}
              type="button"
              role="radio"
              data-look={look.id}
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              aria-label={t("look.item.a11y", { name: lookName(look), hint: lookHint(look.id) })}
              onClick={() => choose(look.id)}
              className={cn(
                "relative flex w-[72px] shrink-0 flex-col items-center rounded-xl",
                FOCUS,
              )}
            >
              <span
                className="relative w-16 overflow-hidden rounded-xl bg-surface"
                style={{
                  height: thumbH,
                  marginTop: (80 - thumbH) / 2,
                  marginBottom: (80 - thumbH) / 2,
                }}
              >
                <SlideImage
                  photo={photo}
                  draft={draft}
                  ratio={ratio}
                  compact
                  edit={{ look: look.id, strength: 100, light: NO_LIGHT }}
                />
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-0 rounded-xl",
                    STATE_LAYER,
                    on && "outline outline-2 -outline-offset-2 outline-foreground",
                  )}
                />
                {on && (
                  <span
                    aria-hidden
                    className="absolute right-1 top-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-white text-black shadow"
                  >
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "mt-1.5 max-w-full truncate text-[12px] leading-4",
                  on ? "font-bold text-foreground" : "font-semibold text-white/75",
                )}
              >
                {lookName(look)}
              </span>
            </button>
          );
        })}
      </div>
      {edit.look !== "original" && (
        // 104 + 62: the names keep clear of Strength, and a carousel's line still fits in 168.
        <div className="mt-1 px-4">
          <div className="flex items-center justify-between text-[13px] leading-[18px]">
            <span className="font-semibold">{t("looks.strength")}</span>
            <span className="tabular-nums text-white/75">
              {t("looks.strength.value", { n: edit.strength })}
            </span>
          </div>
          <EditSlider
            value={edit.strength}
            min={0}
            max={100}
            label={t("looks.strength")}
            valueText={t("looks.strength.vt", { n: edit.strength })}
            className="h-6"
            onChange={onStrength}
            onCommit={onStrengthCommit}
          />
          {photos > 1 && (
            <p className="text-[12px] leading-4 text-muted-foreground">
              {t("looks.allPhotos", { n: photos })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
