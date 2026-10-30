// The soft fill behind a photo a viewer shows whole (frames.ts `viewFit`: a file not within 1 % of
// its box, such as an older post of an odd shape or a GIF): the same photo, a small thumbnail
// scaled up, blurred and darkened, so the box looks full without cutting the photo. The bake's own
// fill (src/lib/create/softFill.ts) is made the same way; a viewer may use a CSS blur, a canvas in
// the bake may not.
import { thumb } from "@/lib/media/thumb";
import { cn } from "@/lib/utils";

export function PhotoFill({ src, className }: { src: string; className?: string }) {
  return (
    <img
      src={thumb(src, 64)}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl brightness-[0.7]",
        className,
      )}
    />
  );
}
