import { useRef } from "react";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { STATE_LAYER } from "./composerHooks";
import { t } from "./copy";
import { ComposerModal } from "@/components/m3/Modal";
import { GuidelinesLink } from "./GuidelinesLink";

const TEXT_BTN = cn(
  "relative inline-flex min-h-12 items-center rounded-full px-3 text-sm font-semibold text-primary",
  FOCUS,
  STATE_LAYER,
);

/**
 * The first-post acknowledgement (spec S11): before a creator's first post ever, once per phone.
 * The guidelines open in a new tab over the app, so the composer stays (in the Android app too:
 * GuidelinesLink). "I understand" saves the acknowledgement and posts; back, Escape or the scrim
 * cancel and stay in the composer.
 */
export function FirstPostAck({
  open,
  lowTier,
  onOk,
  onCancel,
}: {
  open: boolean;
  lowTier: boolean;
  onOk: () => void;
  onCancel: () => void;
}) {
  const okRef = useRef<HTMLButtonElement>(null);
  return (
    <ComposerModal
      open={open}
      lowTier={lowTier}
      enterMs={150}
      exitMs={150}
      role="dialog"
      labelledBy="composer-ack-title"
      describedBy="composer-ack-body"
      initialFocus={okRef}
      onScrim={onCancel}
      className="left-1/2 top-1/2 w-[312px] max-w-[calc(100%-32px)] -translate-x-1/2 -translate-y-1/2 rounded-[28px] bg-surface-elevated p-6"
      closedClass="scale-90"
    >
      <h2 id="composer-ack-title" className="font-display text-[20px] font-bold leading-[26px]">
        {t("ack.title")}
      </h2>
      <p id="composer-ack-body" className="mt-3 text-[15px] leading-[22px] text-muted-foreground">
        {t("ack.body")}
      </p>
      <div className="mt-5 flex items-center justify-end gap-2">
        <GuidelinesLink className={TEXT_BTN}>{t("ack.guidelines")}</GuidelinesLink>
        <button ref={okRef} type="button" onClick={onOk} className={TEXT_BTN}>
          {t("ack.ok")}
        </button>
      </div>
    </ComposerModal>
  );
}
