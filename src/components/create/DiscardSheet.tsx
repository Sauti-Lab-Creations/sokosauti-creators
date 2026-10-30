import { useRef } from "react";
import { cn } from "@/lib/utils";
import { BTN_DANGER, SEGMENT_ON } from "@/components/collab/ui";
import { ComposerModal } from "@/components/m3/Modal";
import { t } from "./copy";
import { STATE_LAYER } from "./composerHooks";

/**
 * Keep editing takes focus when the sheet opens, and focus comes from the caption, so Chrome draws
 * its focus ring. A neutral ring: this sheet carries no orange next to the red Discard.
 */
const KEEP_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-2 focus-visible:ring-offset-popover";

/**
 * The discard sheet (spec S10): back on a composer with changes asks before anything is lost. "Keep
 * editing" is the lower button, nearest the thumb, and has focus; back, Escape or a tap on the
 * scrim also keep editing. Discard returns to the launcher (or closes, from Collabs).
 */
export function DiscardSheet({
  open,
  noun,
  lowTier,
  onDiscard,
  onKeep,
}: {
  open: boolean;
  /** "reel", "video", "photo" or "4 photos". */
  noun: string;
  lowTier: boolean;
  onDiscard: () => void;
  onKeep: () => void;
}) {
  const keepRef = useRef<HTMLButtonElement>(null);
  return (
    <ComposerModal
      open={open}
      lowTier={lowTier}
      enterMs={300}
      exitMs={200}
      role="alertdialog"
      labelledBy="composer-discard-title"
      describedBy="composer-discard-body"
      initialFocus={keepRef}
      onScrim={onKeep}
      className="inset-x-0 bottom-0 mx-auto w-full max-w-[480px] rounded-t-[28px] bg-popover px-6 pb-[max(16px,env(safe-area-inset-bottom))] pt-2 shadow-[var(--highlight-top)]"
      closedClass="translate-y-full"
    >
      <div className="flex h-5 items-center justify-center" aria-hidden>
        <span className="h-1 w-8 rounded-full bg-[#3A342F]" />
      </div>
      <h2
        id="composer-discard-title"
        className="mt-2 font-display text-[20px] font-bold leading-[26px]"
      >
        {t("discard.title")}
      </h2>
      <p
        id="composer-discard-body"
        className="mt-1 text-[15px] leading-[22px] text-muted-foreground"
      >
        {t("discard.body", { kind: noun })}
      </p>
      <div className="mt-6 flex flex-col gap-2">
        <button
          type="button"
          onClick={onDiscard}
          className={cn(BTN_DANGER, "relative min-h-12", STATE_LAYER)}
        >
          {t("discard.discard")}
        </button>
        <button
          ref={keepRef}
          type="button"
          onClick={onKeep}
          className={cn(
            "relative inline-flex min-h-12 w-full items-center justify-center rounded-2xl px-4 text-[15px] font-bold text-white transition active:scale-[0.98] motion-reduce:transition-none",
            SEGMENT_ON,
            KEEP_FOCUS,
            STATE_LAYER,
          )}
        >
          {t("discard.keep")}
        </button>
      </div>
    </ComposerModal>
  );
}
