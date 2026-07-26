/**
 * Pi Network sign-in has no real email address, so we mint a deterministic
 * synthetic one from the Pi username (globally unique on Pi Network). Using the
 * main sokosauti.com domain keeps users easy to track in the backend.
 */
export const PI_EMAIL_DOMAIN = "sokosauti.com";

/** Older namespaced domains used before the switch — still recognised. */
export const PI_EMAIL_DOMAIN_LEGACY = "pi.sokosauti.local";
export const PI_EMAIL_DOMAIN_LEGACY_COM = "pi.sokosauti.com";

/** Normalises a Pi username into a safe local-part. */
export function piEmailLocalPart(piUsername: string): string {
  return piUsername.toLowerCase().replace(/[^a-z0-9_.-]/g, "") || "pi_user";
}

/** Current address: <pi_username>@sokosauti.com */
export function piEmailFor(piUsername: string): string {
  return `${piEmailLocalPart(piUsername)}@${PI_EMAIL_DOMAIN}`;
}

/** Legacy uid-based addresses, kept for lookup + migration. */
export function legacyPiEmailFor(piUid: string): string {
  return `pi_${piUid}@${PI_EMAIL_DOMAIN_LEGACY}`;
}

export function legacyPiComEmailFor(piUid: string): string {
  return `pi_${piUid}@${PI_EMAIL_DOMAIN_LEGACY_COM}`;
}

export function isPiEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return (
    email.endsWith(`@${PI_EMAIL_DOMAIN}`) ||
    email.endsWith(`@${PI_EMAIL_DOMAIN_LEGACY}`) ||
    email.endsWith(`@${PI_EMAIL_DOMAIN_LEGACY_COM}`)
  );
}
