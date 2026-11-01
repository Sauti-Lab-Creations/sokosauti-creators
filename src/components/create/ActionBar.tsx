import { useEffect, useRef, type Ref } from "react";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { STATE_LAYER } from "./composerHooks";
import { t } from "./copy";
import { M3Switch } from "./M3Switch";

/** The data line (S5-j): a big video about to go over mobile data. */
/** `about`: the size is worked out from a trim or Sound off (create-v3 5.7), so "About …". */
export type DataLine = {
  size: string;
  about?: boolean;
  waitForWifi: boolean;
  onWait: (on: boolean) => void;
};

const POST = cn(
  "relative h-14 overflow-hidden rounded-xl text-base leading-5 font-bold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100",
  "after:pointer-events-none after:absolute after:inset-0 after:bg-black after:opacity-0 after:transition-opacity after:duration-200 active:after:opacity-[0.08] active:after:duration-100",
  FOCUS,
);
const POST_ON = "bg-gradient-primary text-primary-foreground shadow-post";
const POST_OFF = "bg-secondary text-[#6E655E]";

/** The "Preparing…" sheen: a light band crossing the button, never a spinner. */
function Shimmer({ lowTier }: { lowTier: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (lowTier || !el || typeof el.animate !== "function") return;
    const anim = el.animate(
      [{ transform: "translateX(-100%)" }, { transform: "translateX(250%)" }],
      { duration: 1200, iterations: Infinity, easing: "ease-in-out" },
    );
    return () => anim.cancel();
  }, [lowTier]);
  if (lowTier) return null;
  return (
    <span
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute inset-y-0 left-0 w-2/5 bg-gradient-to-r from-transparent via-white/25 to-transparent"
    />
  );
}

/**
 * The action bar (spec S5 item 9): fixed to the bottom on #1A1512, lifted by `--kb` when Chrome
 * draws the keyboard over the page (day-1 check D6). One Post button, the composer's only accent;
 * disabled only while there is no usable media. With the keyboard open, "@" and "#" sit on its left
 * and Post narrows by crossfading two widths (no width animation). A big video on mobile data adds
 * the data line with "Wait for Wi-Fi".
 */
export function ActionBar({
  label,
  disabled,
  preparing,
  keyboard,
  dataLine,
  lowTier,
  barRef,
  onPost,
  onInsert,
}: {
  /** The button's text, or null for a skeleton while the kind isn't known (the mixed dialog). */
  label: string | null;
  /** No usable media yet: the one allowed disabled state. */
  disabled: boolean;
  /** The tap is queued while the media is made ready: "Preparing…" in a shimmer. */
  preparing: boolean;
  /** The keyboard is open over the caption: show "@" and "#". */
  keyboard: boolean;
  dataLine: DataLine | null;
  lowTier: boolean;
  barRef: Ref<HTMLDivElement>;
  onPost: () => void;
  onInsert: (char: "@" | "#") => void;
}) {
  const fade = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-[opacity,transform,translate,scale] duration-150 ease-standard";
  const text = preparing ? t("post.preparing") : label;
  const post = (narrow: boolean) => {
    const visible = keyboard === narrow;
    return (
      <button
        type="button"
        aria-disabled={disabled || undefined}
        aria-hidden={visible ? undefined : true}
        tabIndex={visible ? undefined : -1}
        onClick={() => {
          if (!disabled) onPost();
        }}
        className={cn(
          POST,
          disabled ? POST_OFF : POST_ON,
          "absolute inset-y-0 right-0",
          narrow ? "left-[104px]" : "left-0",
          fade,
          visible ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        {preparing && <Shimmer lowTier={lowTier} />}
        {text === null ? (
          <span
            aria-hidden
            className="relative mx-auto block h-[18px] w-24 rounded-sm bg-white/10"
          />
        ) : (
          <span className="relative">{text}</span>
        )}
      </button>
    );
  };
  const accessory = (char: "@" | "#", a11y: string, glyph: string) => (
    <button
      type="button"
      aria-label={a11y}
      tabIndex={keyboard ? undefined : -1}
      aria-hidden={keyboard ? undefined : true}
      // Keep the caption focused (and the keyboard up) while tapping.
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onInsert(char)}
      className={cn(
        "relative grid h-11 w-11 place-items-center rounded-md bg-surface-elevated font-display text-lg font-semibold",
        FOCUS,
        STATE_LAYER,
      )}
    >
      {glyph}
    </button>
  );
  return (
    <div
      ref={barRef}
      className="fixed inset-x-0 z-[71] mx-auto w-full max-w-[480px] border-t border-hairline bg-popover px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3"
      style={{ bottom: "var(--kb, 0px)" }}
    >
      {dataLine && (
        <div className="mb-2 flex h-10 items-center justify-between gap-3 text-[13px] leading-[18px]">
          {/* Wraps rather than cuts: "uses mobile data" is the point of the line, and "About …"
              fills a 360 px phone's width. Two lines of 18 px fit the row's 40, so the bar keeps
              its height. */}
          <span className="line-clamp-2 min-w-0 tabular-nums text-muted-foreground">
            {dataLine.about
              ? t("data.line.about", { size: dataLine.size })
              : t("data.line", { size: dataLine.size })}
          </span>
          <span className="flex shrink-0 items-center">
            <span id="composer-wifi-label">{t("data.wait")}</span>
            <M3Switch
              checked={dataLine.waitForWifi}
              labelledBy="composer-wifi-label"
              onChange={dataLine.onWait}
              className="-mr-1"
            />
          </span>
        </div>
      )}
      <div className="relative h-14">
        <div
          className={cn(
            "absolute inset-y-0 left-0 flex items-center gap-2",
            fade,
            keyboard
              ? "opacity-100"
              : cn("pointer-events-none opacity-0", !lowTier && "-translate-x-2"),
          )}
        >
          {accessory("@", t("acc.at.a11y"), t("acc.at"))}
          {accessory("#", t("acc.hash.a11y"), t("acc.hash"))}
        </div>
        {post(false)}
        {post(true)}
      </div>
    </div>
  );
}
