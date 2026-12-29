// Width-optimised images from Supabase Storage (create-v3 1.5): `/object/` URLs become
// `/render/image/` URLs at a given width, width only with `resize=contain`, so the native aspect
// ratio is kept (never cropped; the surface's own centred cover does any cut). Any other URL (a
// local object URL, a fixture) comes back as it is.

/** `url` at `width` CSS px wide (quality 70), when Storage can render it; else `url`. */
export function thumb(url: string | null | undefined, width: number): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.pathname.includes("/storage/v1/object/")) {
      u.pathname = u.pathname.replace("/object/", "/render/image/");
      u.searchParams.set("width", String(Math.max(1, Math.round(width))));
      // Width only + contain keeps the native aspect ratio (never crops).
      u.searchParams.set("resize", "contain");
      u.searchParams.set("quality", "70");
      return u.toString();
    }
  } catch {
    /* not a URL — return as-is */
  }
  return url;
}

/** Whether the phone asked for less data (Save-Data): grids then load 1× thumbnails. */
export function saveData(): boolean {
  try {
    const c = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    return !!c?.saveData;
  } catch {
    return false;
  }
}

/** The renditions a Home card asks Storage for (it spans the phone, at most 480 px wide). */
export const HOME_WIDTHS = [480, 720, 1080, 1440] as const;
/**
 * The wider renditions offered for an image drawn wider than its card. A fixed ladder, not the exact
 * width: the shape comes from the loaded rendition, whose rounding differs a pixel from one width to
 * the next, and an exact width would ask again for every one. 2400: a whole photo's longest edge.
 */
export const HOME_WIDE_WIDTHS = [1920, 2400] as const;
export const HOME_WIDEST = 2400;

/**
 * How much wider than its card Home's cover draws an image (owner, 1 Nov 2026, "B Instagram 4:5"):
 * one wider than the card (a panorama in its 1.91 card, a 16:9 slide in a 4:5 carousel's card) is
 * drawn as tall as the card, so `raw / box` times its width; a taller one is drawn as wide as the
 * card (1). Unknown shape: 1.
 */
export function homeCoverScale(raw: number | null | undefined, box: number): number {
  // In steps of 0.05, up: a pixel's rounding in the rendition doesn't change `sizes`.
  return raw && raw > 0 && box > 0 && raw > box * 1.01 ? Math.ceil((raw / box) * 20) / 20 : 1;
}

/**
 * `srcSet` and `sizes` for an image on Home: `sizes` is the width the cover draws it at, not the
 * card's, and a rendition that wide is offered (1920 or 2400), so a panorama or a wide slide is
 * fetched as sharp as a tall photo (it was fetched at the card's width and enlarged about 2×). The
 * shape is known once the photo's header (or the photo) has loaded, so such an image is asked for a
 * second time, wider; a tall or in-range one never is.
 */
export function homeImageSources(
  url: string,
  raw: number | null | undefined,
  box: number,
): { srcSet: string; sizes: string } {
  const k = homeCoverScale(raw, box);
  const widths: number[] = [...HOME_WIDTHS];
  // The drawn width on a 360 px phone at 3× (1080 device px across the card), up the ladder.
  const need = 1080 * k;
  if (need > widths[widths.length - 1]) {
    widths.push(HOME_WIDE_WIDTHS.find((w) => w >= need) ?? HOME_WIDEST);
  }
  return {
    srcSet: widths.map((w) => `${thumb(url, w)} ${w}w`).join(", "),
    sizes:
      k > 1
        ? `(max-width: 640px) ${Math.ceil(100 * k)}vw, ${Math.ceil(480 * k)}px`
        : "(max-width: 640px) 100vw, 480px",
  };
}
