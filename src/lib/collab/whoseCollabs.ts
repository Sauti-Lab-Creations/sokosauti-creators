// Which Collabs a signed-in account gets once its profile has loaded. Pure.
//
// Owner, 2 Nov 2026: "when a brand is upgrading to premium do not LIST brand in the creator
// directory", and a brand sees only what Premium really gives a brand. A brand account is never
// listed (src/lib/directory.server.ts), so every part of Premium Collabs would be untrue for it:
// the Creator Directory line and checklist, the availability setting brands "see", the booking
// link, the rate card brands "book you at", and "Brands find you…". A brand therefore gets the
// brand line, on Free and on Premium alike; a creator gets Premium Collabs or the Free paywall.

export type WhoseCollabs = "premium" | "free" | "brand";

export function whoseCollabs(
  profile: { is_premium?: boolean | null; is_brand?: boolean | null } | null | undefined,
): WhoseCollabs {
  if (profile?.is_brand) return "brand";
  return profile?.is_premium ? "premium" : "free";
}
