/**
 * What sign-in sends as `identifier`: the typed value trimmed, with one leading "@" removed, so a
 * username typed the way people write it ("@iam_ian") is a username, not an email (unifiedSignIn
 * treats any value containing "@" as an email). An email keeps its "@"; only one "@" is removed.
 */
export function signInIdentifier(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
}

/** Whether a sign-in identifier is an email (and so can prefill Forgot password). */
export function isEmailIdentifier(identifier: string): boolean {
  return /^[^@\s]+@[^@\s]+$/.test(identifier);
}

/** A plain check that an address is whole: something@domain.tld, no spaces. */
export function looksLikeEmail(value: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
}
