import { useRef } from "react";
import { Info } from "lucide-react";
import type { EditReason } from "@/lib/create/videoEdit";
import { cn } from "@/lib/utils";
import { FOCUS, SEGMENT_ON } from "@/components/collab/ui";
import { ComposerModal } from "@/components/m3/Modal";
import { STATE_LAYER } from "./composerHooks";
import { formatSize, t } from "./copy";

/** The sheet's body for a reason (spec 8.1 `tools.fewer.*`). */
function toolsInfoBody(reason: EditReason, need?: number): string {
  if (reason === "noStorage") return t("tools.fewer.noStorage");
  if (reason === "lowSpace") {
    return t("tools.fewer.lowSpace", { size: formatSize(Math.max(1_000_000, need ?? 0)) });
  }
  return t("tools.fewer.unsupported");
}

/**
 * "Why are some video tools missing?" (create-v3 5.2): a small Material 3 sheet, "Video tools on
 * this phone", with the one reason Trim and Sound were left out and OK. Back, Escape, a tap on the
 * scrim and OK close it; focus starts on OK and goes back to the Info button.
 */
export function ToolsInfoSheet({
  open,
  reason,
  need,
  lowTier,
  onClose,
}: {
  open: boolean;
  reason: EditReason | null;
  need?: number;
  lowTier: boolean;
  onClose: () => void;
}) {
  const okRef = useRef<HTMLButtonElement>(null);
  return (
    <ComposerModal
      open={open && !!reason}
      lowTier={lowTier}
      enterMs={300}
      exitMs={200}
      role="dialog"
      labelledBy="composer-tools-info-title"
      describedBy="composer-tools-info-body"
      initialFocus={okRef}
      onScrim={onClose}
      className="inset-x-0 bottom-0 mx-auto w-full max-w-[480px] rounded-t-[28px] bg-popover px-6 pb-[max(16px,env(safe-area-inset-bottom))] pt-2 shadow-[var(--highlight-top)]"
      closedClass="translate-y-full"
    >
      <div className="flex h-5 items-center justify-center" aria-hidden>
        <span className="h-1 w-8 rounded-full bg-[#3A342F]" />
      </div>
      <div className="mt-2 flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-elevated">
          <Info className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2
            id="composer-tools-info-title"
            className="font-display text-[20px] font-bold leading-[26px]"
          >
            {t("tools.fewer.title")}
          </h2>
          <p
            id="composer-tools-info-body"
            className="mt-1 text-[15px] leading-[22px] text-muted-foreground"
          >
            {reason ? toolsInfoBody(reason, need) : ""}
          </p>
        </div>
      </div>
      <div className="mt-6 flex justify-end">
        <button
          ref={okRef}
          type="button"
          onClick={onClose}
          className={cn(
            "relative inline-flex min-h-12 min-w-24 items-center justify-center rounded-2xl px-6 text-[15px] font-bold text-white transition active:scale-[0.98] motion-reduce:transition-none",
            SEGMENT_ON,
            FOCUS,
            STATE_LAYER,
          )}
        >
          {t("tools.fewer.ok")}
        </button>
      </div>
    </ComposerModal>
  );
}
