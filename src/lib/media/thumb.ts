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
