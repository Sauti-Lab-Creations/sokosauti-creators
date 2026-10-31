// The soft fill behind a photo a viewer shows whole (frames.ts `viewFit`: a file not within 1 % of
// its box, such as an older post of an odd shape or a GIF): the same photo, a small thumbnail
// scaled up, blurred and darkened, so the box looks full without cutting the photo. The bake's own
// fill (src/lib/create/softFill.ts) is made the same way; a viewer may use a CSS blur, a canvas in
// the bake may not. The composer previews a GIF slide (posted as it is, never baked) over
// `LocalPhotoFill`, the same fill from the preview, so the stage matches Home and the post sheet.
import { useEffect, useRef } from "react";
import { thumb } from "@/lib/media/thumb";
import { cn } from "@/lib/utils";

/** The thumbnail's width in CSS px: small enough to be a wash of the photo's colours. */
export const FILL_THUMB_PX = 64;

/** The fill's look: the small copy covering the box, blurred and darkened. */
const FILL_CLASS =
  "pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl brightness-[0.7]";

export function PhotoFill({ src, className }: { src: string; className?: string }) {
  return (
    <img
      src={thumb(src, FILL_THUMB_PX)}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn(FILL_CLASS, className)}
    />
  );
}

/**
 * The same fill from a local preview (an object URL has no Storage thumbnail): the preview drawn
 * `FILL_THUMB_PX` wide on a canvas, which then takes the viewer's blur and darkening.
 */
export function LocalPhotoFill({ src, className }: { src: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (!live || !img.naturalWidth || !img.naturalHeight) return;
      const w = FILL_THUMB_PX;
      const h = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);
    };
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return <canvas ref={ref} aria-hidden className={cn(FILL_CLASS, className)} />;
}
