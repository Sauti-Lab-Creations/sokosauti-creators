// The matte behind a photo shown whole in a box of another shape (owner, 1 Nov 2026: plain black,
// never a blur). The post sheet draws it under a photo file that isn't within 1 % of its box
// (frames.ts `viewFit`: a photo taller than 9:16, a carousel's photo of another shape, a GIF), a grid
// card under a letterboxed one, and the composer under a file it shows whole in a box of another
// shape. Never on Home (its card fills, `homeFrame`) and never inside a stored file. It replaced the
// blurred soft fill (PhotoFill, LocalPhotoFill, SoftFill): no fill thumbnail is fetched any more.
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
