import { useId } from "react";
import { cn } from "@/lib/utils";
import { t } from "@/components/create/copy";
import { M3Switch } from "@/components/create/M3Switch";

/**
 * The Sound tab (create-v3 5.7, 72 px): one row, "Original sound" with the composer's switch (on
 * by default) and what will post. Off posts the video with no audio track (the copy path drops it).
 * A video with no sound shows the row unavailable and says so.
 */
export function SoundPanel({
  mute,
  hasAudio,
  onMute,
}: {
  mute: boolean;
  /** The file has sound to keep or drop. */
  hasAudio: boolean;
  onMute: (on: boolean) => void;
}) {
  const labelId = useId();
  const subId = useId();
  const sub = !hasAudio ? t("sound.none") : mute ? t("sound.off") : t("sound.on");
  return (
    <div
      aria-disabled={!hasAudio || undefined}
      className="flex min-h-[72px] items-center gap-3 px-4 py-2"
    >
      <span className={cn("min-w-0 flex-1", !hasAudio && "opacity-60")}>
        <span id={labelId} className="block text-[15px] font-semibold leading-5">
          {t("sound.original")}
        </span>
        <span
          id={subId}
          aria-live="polite"
          className="mt-0.5 block text-[13px] leading-[18px] text-white/70"
        >
          {sub}
        </span>
      </span>
      <M3Switch
        checked={hasAudio && !mute}
        disabled={!hasAudio}
        labelledBy={labelId}
        describedBy={subId}
        onChange={(on) => onMute(!on)}
        className="-mr-1"
      />
    </div>
  );
}
