/**
 * Pi Network sign-in has no real email address, so we mint a deterministic
 * synthetic one from the Pi username (globally unique on Pi Network). Using
 * <pi_username>@pi.sokosauti.com keeps Pi accounts readable and easy to track
 * in the backend, while the `pi.` subdomain keeps them clearly separated from
 * real sokosauti.com mailboxes.
 */
export const PI_EMAIL_DOMAIN = "pi.sokosauti.com";

/** Older domains used before the switch — still recognised for lookup/migration. */
export const PI_EMAIL_DOMAIN_LEGACY_LOCAL = "pi.sokosauti.local";
export const PI_EMAIL_DOMAIN_LEGACY_ROOT = "sokosauti.com";

/** Normalises a Pi username into a safe local-part. */
export function piEmailLocalPart(piUsername: string): string {
  return piUsername.toLowerCase().replace(/[^a-z0-9_.-]/g, "") || "pi_user";
}

/** Current address: <pi_username>@pi.sokosauti.com */
export function piEmailFor(piUsername: string): string {
  return `${piEmailLocalPart(piUsername)}@${PI_EMAIL_DOMAIN}`;
}

/** Previous username-based address: <pi_username>@sokosauti.com */
export function legacyRootEmailFor(piUsername: string): string {
  return `${piEmailLocalPart(piUsername)}@${PI_EMAIL_DOMAIN_LEGACY_ROOT}`;
}

/** Original uid-based addresses, kept for lookup + migration. */
export function legacyPiEmailFor(piUid: string): string {
  return `pi_${piUid}@${PI_EMAIL_DOMAIN_LEGACY_LOCAL}`;
}

export function legacyPiComEmailFor(piUid: string): string {
  return `pi_${piUid}@${PI_EMAIL_DOMAIN}`;
}

export function isPiEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return (
    email.endsWith(`@${PI_EMAIL_DOMAIN}`) ||
    email.endsWith(`@${PI_EMAIL_DOMAIN_LEGACY_LOCAL}`) ||
    // Legacy username@sokosauti.com Pi accounts.
    /^pi_[0-9a-f-]{8,}@sokosauti\.com$/i.test(email) ||
    email.endsWith(`@${PI_EMAIL_DOMAIN_LEGACY_ROOT}`)
  );
}
