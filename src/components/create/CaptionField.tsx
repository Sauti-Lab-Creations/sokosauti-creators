import { useLayoutEffect, useRef, type Ref, type RefObject } from "react";
import { AlertCircle } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { t } from "./copy";
import { STATE_LAYER } from "./composerHooks";
import { CAPTION_MAX, capCaption, captionTokens, counterTone } from "./composerLogic";

/** Three lines at least, ten at most, then it scrolls (Inter 17/24). */
const MIN_HEIGHT = 72;
const MAX_HEIGHT = 240;

const TEXT = "px-4 text-[17px] leading-6 whitespace-pre-wrap break-words [overflow-wrap:anywhere]";

/**
 * The caption (spec S5 item 6): a borderless textarea that grows from 3 to 10 lines, over a mirror
 * that colours #tags and @handles. Under it a hairline (red with a link in it) and the helper row:
 * the link error or the restored note on the left, the counter from 1,800 characters on the right.
 * The caption is capped at 2,000 UTF-16 units, as createPost counts; reaching the cap ticks once.
 */
export function CaptionField({
  value,
  onChange,
  linkMatch,
  restored,
  onClearRestored,
  fieldRef,
  helperRef,
  onFocus,
  onBlur,
}: {
  value: string;
  onChange: (next: string) => void;
  /** The text a link check objects to (S5-c), or null. */
  linkMatch: string | null;
  /** Show "We kept your caption from last time." with Clear (S5-k). */
  restored: boolean;
  onClearRestored: () => void;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** The helper row, shaken when Post finds a link. */
  helperRef: Ref<HTMLDivElement>;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const area = fieldRef;
  const mirror = useRef<HTMLDivElement>(null);

  // Grow with the text, from 3 lines to 10.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "0px";
    const h = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, el.scrollHeight));
    el.style.height = `${h}px`;
    if (mirror.current) mirror.current.scrollTop = el.scrollTop;
  }, [value, area]);

  const tone = counterTone(value.length);
  const helperId = "composer-caption-helper";
  return (
    <div>
      <div className="relative">
        <div
          ref={mirror}
          aria-hidden
          className={cn(TEXT, "pointer-events-none absolute inset-0 overflow-hidden")}
        >
          {captionTokens(value).map((part, i) =>
            part.tag ? (
              <span key={i} className="text-primary/90">
                {part.text}
              </span>
            ) : (
              <span key={i} className="text-foreground">
                {part.text}
              </span>
            ),
          )}
          {"​"}
        </div>
        <textarea
          ref={area}
          value={value}
          maxLength={CAPTION_MAX}
          rows={3}
          aria-label={t("caption.a11y")}
          aria-describedby={helperId}
          aria-invalid={linkMatch ? true : undefined}
          placeholder={t("caption.placeholder")}
          onChange={(e) => {
            const next = capCaption(e.target.value);
            if (next.length >= CAPTION_MAX && value.length < CAPTION_MAX) haptic("tick");
            onChange(next);
          }}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
          }}
          onFocus={onFocus}
          onBlur={onBlur}
          className={cn(
            TEXT,
            "scrollbar-hide relative block w-full resize-none bg-transparent text-transparent caret-white outline-none placeholder:text-muted-foreground",
          )}
          style={{ minHeight: MIN_HEIGHT, maxHeight: MAX_HEIGHT }}
        />
      </div>
      <div className={cn("mx-4 h-px", linkMatch ? "bg-destructive" : "bg-hairline")} />
      <div
        ref={helperRef}
        id={helperId}
        className="mx-4 flex min-h-6 items-center justify-between gap-3 text-xs leading-4"
      >
        <div className="min-w-0 flex-1">
          {linkMatch ? (
            <p className="flex items-center gap-1 text-destructive">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{t("caption.linkError", { match: linkMatch })}</span>
            </p>
          ) : restored ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <span>{t("restored.note")}</span>
              <button
                type="button"
                onClick={onClearRestored}
                className={cn(
                  "relative -my-2.5 inline-flex min-h-11 items-center rounded-sm px-1 font-semibold text-primary",
                  FOCUS,
                  STATE_LAYER,
                )}
              >
                {t("restored.clear")}
              </button>
            </p>
          ) : null}
        </div>
        {tone !== "hidden" && (
          <span
            className={cn(
              "shrink-0 tabular-nums",
              tone === "muted" && "text-muted-foreground",
              tone === "warn" && "text-warning",
              tone === "max" && "text-destructive",
            )}
          >
            {t("caption.counter", { count: value.length })}
          </span>
        )}
      </div>
    </div>
  );
}
