// The matte behind a photo shown whole (owner, 1 Nov 2026: plain black, never a blur). A viewer
// draws it under a photo file that isn't within 1 % of its box (frames.ts `viewFit`: an older post of
// another shape, a GIF, a photo taller than 9:16), and the composer under a slide it shows whole
// (`photoFit` "contain"), as the bake fills the rest of R with PHOTO_MATTE. It replaced the blurred
// soft fill (PhotoFill, LocalPhotoFill, SoftFill): no fill thumbnail is fetched any more.
import { PHOTO_MATTE } from "@/lib/media/frames";
import { cn } from "@/lib/utils";

export function PhotoMatte({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      data-photo-matte=""
      className={cn("pointer-events-none absolute inset-0", className)}
      style={{ backgroundColor: PHOTO_MATTE }}
    />
  );
}
