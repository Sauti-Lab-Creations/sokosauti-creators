// The link a creator shares with brands. Same rule and URL as /account: a
// verified Premium creator whose listing is live gets the SokoSauti booking
// page; everyone else gets their public creator profile. Pure.

export type ShareLink = {
  kind: "booking" | "profile";
  url: string;
  /** Short, readable form for the screen; the full URL is what gets shared. */
  display: string;
};

type LinkProfile = {
  handle?: string | null;
  verified?: boolean | null;
  is_premium?: boolean | null;
};

/** Strips the scheme and "www.", then middle-truncates to `max` characters. */
export function displayUrl(url: string, max = 44): string {
  const bare = url.replace(/^https?:\/\//, "").replace(/^www\./, "");
  if (bare.length <= max) return bare;
  const parts = bare.split("/");
  const host = parts[0] ?? "";
  const tail: string[] = [];
  for (let i = parts.length - 1; i > 0; i -= 1) {
    const next = [parts[i], ...tail].join("/");
    if (`${host}/…/${next}`.length > max) break;
    tail.unshift(parts[i]!);
  }
  if (tail.length) return `${host}/…/${tail.join("/")}`;
  return `${bare.slice(0, max - 1)}…`;
}

export function profileLinkFor(
  profile: LinkProfile | null | undefined,
  listingStatus: "listed" | "pending" | null | undefined,
): ShareLink | null {
  const handle = String(profile?.handle ?? "")
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
  if (!handle) return null;
  const booking = !!profile?.verified && !!profile?.is_premium && listingStatus === "listed";
  const url = booking
    ? `https://www.sokosauti.com/dashboard/digital-creators/@${handle}`
    : `https://creators.sokosauti.com/c/${handle}`;
  return { kind: booking ? "booking" : "profile", url, display: displayUrl(url) };
}
