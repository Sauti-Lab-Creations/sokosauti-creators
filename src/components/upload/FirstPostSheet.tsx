// The first-post sheet (spec S16-c): a creator's first post ever went live, so instead of the Live
// card a sheet says they're live on SokoSauti and offers to share their profile (the phone's share
// sheet, or the link copied where there is none). It waits until the app is on screen and no other
// sheet or the composer is open. Back closes it (useBackToClose). On home, JustPosted still shows
// under it.
import { useEffect, useState } from "react";
import { CollabSheet } from "@/components/collab/CollabSheet";
import { BTN_GRADIENT, BTN_QUIET } from "@/components/collab/ui";
import { useBackToClose } from "@/components/collab/useBackToClose";
import { useCreateActive } from "@/components/create/createStore";
import { track } from "@/lib/analytics/track";
import { haptic } from "@/lib/android/haptics";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import type { Job } from "@/lib/upload/uploadMachine";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { usePageVisible } from "./hooks";
import { Thumb } from "./parts";
import { jobThumb, profileShareUrl } from "./uploadUi";

export type FirstPostSheetProps = {
  open: boolean;
  /** The creator's first post, for its thumbnail. */
  job: Job | null;
  /** The creator's handle, for the share link `https://creators.sokosauti.com/c/{handle}`. */
  handle: string | null;
  onClose(): void;
};

/** How often a waiting sheet checks whether another sheet has closed. */
const WAIT_MS = 1000;

/** Another dialog (a sheet, the tray, a report) is on screen. */
function otherDialogOpen(): boolean {
  return !!document.querySelector('[role="dialog"], [role="alertdialog"]');
}

export function FirstPostSheet({ open, job, handle, onClose }: FirstPostSheetProps) {
  const visible = usePageVisible();
  const createActive = useCreateActive();
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const url = profileShareUrl(handle);

  // Wait for a clear screen, then stay open until closed.
  useEffect(() => {
    if (!open) {
      setShown(false);
      setCopied(null);
      return;
    }
    if (shown || !visible || createActive) return;
    const check = () => {
      if (!otherDialogOpen()) setShown(true);
    };
    check();
    const timer = setInterval(check, WAIT_MS);
    return () => clearInterval(timer);
  }, [open, shown, visible, createActive]);

  useEffect(() => {
    if (shown) haptic("success");
  }, [shown]);

  useBackToClose(shown, onClose);
  useEffect(() => (shown ? pushThemeColor(THEME_COLORS.sheet) : undefined), [shown]);

  const share = async () => {
    if (!url) return;
    track("first_post_share");
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ url });
        return;
      } catch (e) {
        if ((e as { name?: string } | null)?.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied("ok");
    } catch {
      // No clipboard either: the link is shown to copy by hand.
      setCopied("failed");
    }
  };

  return (
    <CollabSheet
      open={shown}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      // The title names the sheet for TalkBack; on screen it sits under the thumbnail (S16-c).
      title={<span className="sr-only">{t("first.title")}</span>}
      contentClassName="bg-popover"
      footer={
        <div className="flex flex-col gap-2">
          {url && (
            <button type="button" onClick={() => void share()} className={BTN_GRADIENT}>
              {t("first.share")}
            </button>
          )}
          {/* Neutral text: the share button is the sheet's one accent. */}
          <button
            type="button"
            onClick={onClose}
            className={cn(BTN_QUIET, "w-full text-foreground")}
          >
            {t("first.done")}
          </button>
        </div>
      }
    >
      <div className="flex flex-col items-center pt-2 text-center">
        <Thumb
          {...(job ? jobThumb(job) : { url: null })}
          kind={job?.kind ?? "Photo"}
          className="h-[120px] w-24 rounded-lg"
        />
        <p aria-hidden className="mt-4 font-display text-[20px] font-bold leading-[26px]">
          {t("first.title")}
        </p>
        <p className="mt-2 text-[15px] leading-[22px] text-muted-foreground">{t("first.body")}</p>
        <p
          role="status"
          className="mt-3 min-h-[18px] select-all text-[13px] font-semibold leading-[18px] text-foreground [overflow-wrap:anywhere]"
        >
          {copied === "ok" ? t("first.copied") : copied === "failed" ? url : ""}
        </p>
      </div>
    </CollabSheet>
  );
}
