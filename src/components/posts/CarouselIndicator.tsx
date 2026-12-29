// A carousel's place, on Home and in the post sheet (reels-rename 5.2): "1/5" over the photo's
// top-right and the dots on the page, never over the photo. Before, the dots sat over the photo and
// the inactive ones (white at 50 %) vanished on a bright sky, leaving one white pill. In the post
// sheet the dots have their own row under the photo; on Home they sit in the card's action row,
// between Share and Save, as Instagram's do, so a carousel's card is no taller than a photo's
// (home-fit: a row of its own pushed a 4:5 carousel's actions 20 px under the dock).
import { t } from "@/components/posts/copy";
import { cn } from "@/lib/utils";
import { ACTION_ROW_DOTS, dotWindow } from "./dotWindow";

/**
 * Where a Home carousel is (reels-rename 5.2): "1/5" over the photo's top-right, read out as
 * "Photo 1 of 5" when it changes. It replaced the Layers count, which said only how many.
 */
export function CarouselCounter({ index, count }: { index: number; count: number }) {
  const vars = { i: index + 1, n: count };
  return (
    <span
      aria-live="polite"
      className="pointer-events-none absolute right-2 top-2 z-20 rounded-full bg-black/55 px-2 py-1 text-[12px] font-semibold leading-4 tabular-nums text-white"
    >
      <span aria-hidden>{t("carousel.counter", vars)}</span>
      <span className="sr-only">{t("carousel.counter.a11y", vars)}</span>
    </span>
  );
}

/**
 * The carousel's dots. Decoration only; the counter is what is read. `inActions`: Home's action row
 * (no row of its own, at most ACTION_ROW_DOTS, a smaller dot at an end with more beyond it);
 * otherwise the post sheet's own 20 px row under the photo, every dot.
 */
export function CarouselDots({
  index,
  count,
  inActions = false,
}: {
  index: number;
  count: number;
  inActions?: boolean;
}) {
  const { start, end } = inActions
    ? dotWindow(index, count, ACTION_ROW_DOTS)
    : { start: 0, end: count };
  const dots = [];
  for (let i = start; i < end; i++) {
    const more = (i === start && start > 0) || (i === end - 1 && end < count);
    dots.push(
      <span
        key={i}
        data-dot={i === index ? "on" : more ? "more" : "off"}
        className={cn(
          "rounded-full transition-all motion-reduce:transition-none",
          i === index
            ? "h-1.5 w-4 bg-primary"
            : more
              ? "h-1 w-1 bg-muted-foreground/40"
              : "h-1.5 w-1.5 bg-muted-foreground/40",
        )}
      />,
    );
  }
  return (
    <div
      aria-hidden
      data-carousel-dots={inActions ? "actions" : ""}
      className={cn(
        "flex items-center justify-center gap-1",
        inActions ? "shrink-0" : "h-5 bg-background",
      )}
    >
      {dots}
    </div>
  );
}
