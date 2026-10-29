// The mixed selection dialog (spec S4): photos and a video were picked together, and a post holds
// up to 10 photos or one video. A Radix dialog styled as a Material 3 alert dialog. "Use the video"
// keeps the first video, "Use {n} photos" the first 10 photos; Escape, the scrim and Android back
// (through the back stack) cancel the pick.
import * as Dialog from "@radix-ui/react-dialog";
import { useRef } from "react";
import { FOCUS } from "@/components/collab/ui";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { STATE_LAYER } from "./shellUi";

const ACTION = cn(
  FOCUS,
  "group relative inline-flex min-h-12 items-center overflow-hidden rounded-full px-3 text-[14px] font-semibold leading-5 text-primary",
);

export function MixedDialog({
  photos,
  lowTier,
  onChoose,
}: {
  /** How many photos "Use {n} photos" keeps (the first 10 at most). */
  photos: number;
  lowTier: boolean;
  /** The answer: keep the video, keep the photos, or (null) cancel the pick. */
  onChoose: (choice: "video" | "photos" | null) => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const motion = lowTier
    ? "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-[120ms]"
    : "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-90 data-[state=open]:duration-150 ease-standard";
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onChoose(null)}>
      <Dialog.Portal>
        <Dialog.Overlay
          className={cn(
            "fixed inset-0 z-[72] bg-scrim",
            lowTier
              ? "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-[120ms]"
              : "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-150",
          )}
        />
        <Dialog.Content
          role="alertdialog"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            first.current?.focus();
          }}
          className={cn(
            "fixed left-1/2 top-1/2 z-[72] w-[312px] max-w-[calc(100%-48px)] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-surface-elevated p-6 focus:outline-none",
            motion,
          )}
        >
          <Dialog.Title className="font-display text-[20px] font-bold leading-[26px]">
            {t("mixed.title")}
          </Dialog.Title>
          <Dialog.Description className="mt-4 text-[15px] leading-[22px] text-muted-foreground">
            {t("mixed.body")}
          </Dialog.Description>
          <div className="-mr-3 mt-6 flex flex-wrap justify-end gap-2">
            <button ref={first} type="button" className={ACTION} onClick={() => onChoose("video")}>
              <span aria-hidden="true" className={STATE_LAYER} />
              {t("mixed.useVideo")}
            </button>
            <button type="button" className={ACTION} onClick={() => onChoose("photos")}>
              <span aria-hidden="true" className={STATE_LAYER} />
              {photos === 1 ? t("mixed.usePhoto") : t("mixed.usePhotos", { n: photos })}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
