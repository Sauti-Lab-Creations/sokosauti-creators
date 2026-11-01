// A carousel's place, on Home and in the post sheet (reels-rename 5.2): "1/5" over the photo's
// top-right and the dots in their own row under the photo. Before, the dots sat over the photo and
// the inactive ones (white at 50 %) vanished on a bright sky, leaving one white pill.
import { t } from "@/components/posts/copy";
import { cn } from "@/lib/utils";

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
 * The carousel's dots, under the photo in their own 20 px row (reels-rename 5.2): on the page, not
 * over the photo, so a bright photo can't hide them. Decoration only; the counter is what is read.
 */
export function CarouselDots({ index, count }: { index: number; count: number }) {
  return (
    <div
      aria-hidden
      data-carousel-dots=""
      className="flex h-5 items-center justify-center gap-1 bg-background"
    >
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={cn(
            "h-1.5 rounded-full transition-all motion-reduce:transition-none",
            i === index ? "w-4 bg-primary" : "w-1.5 bg-muted-foreground/40",
          )}
        />
      ))}
    </div>
  );
}
