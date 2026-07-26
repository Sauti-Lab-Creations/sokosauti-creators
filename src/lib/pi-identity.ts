/**
 * Pi Network sign-in has no real email address, so we mint a deterministic
 * synthetic one keyed on the Pi uid. It lives on the sokosauti.com domain for
 * easier tracking; `pi.` keeps it clearly namespaced and it is never delivered to.
 */
export const PI_EMAIL_DOMAIN = "pi.sokosauti.com";

/** Legacy domain used before the sokosauti.com switch — still recognised. */
export const PI_EMAIL_DOMAIN_LEGACY = "pi.sokosauti.local";

export function piEmailFor(piUid: string): string {
  return `pi_${piUid}@${PI_EMAIL_DOMAIN}`;
}

export function legacyPiEmailFor(piUid: string): string {
  return `pi_${piUid}@${PI_EMAIL_DOMAIN_LEGACY}`;
}

export function isPiEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return (
    email.endsWith(`@${PI_EMAIL_DOMAIN}`) || email.endsWith(`@${PI_EMAIL_DOMAIN_LEGACY}`)
  );
}
