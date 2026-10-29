// Where to go after sign-in: a page that sent someone to /auth (the safety email links to
// /admin/reports?report=…), kept through password and Google sign-in.

const SITE = "https://creators.sokosauti.com";
const KEY = "sokosauti.afterSignIn";

/**
 * A same-site path to return to after sign-in, or undefined. The value is resolved as a URL and
 * must stay on this site: control characters (a browser drops tabs and newlines, so "/\t/evil"
 * would become "//evil"), backslashes and protocol-relative paths are refused.
 */
export function safeRedirect(value: unknown): string | undefined {
  if (typeof value !== "string" || !value || value.length > 500) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F\\]/.test(value)) return undefined;
  if (!value.startsWith("/") || value.startsWith("//")) return undefined;
  let url: URL;
  try {
    url = new URL(value, SITE);
  } catch {
    return undefined;
  }
  if (url.origin !== SITE || url.pathname.startsWith("/auth")) return undefined;
  // Resolving collapses dot segments ("/.//evil" becomes "//evil"), so check the result too.
  const path = url.pathname + url.search + url.hash;
  if (path.startsWith("//") || path.startsWith("/\\")) return undefined;
  return path;
}

/** How long a kept return path stays usable: long enough for Google's account chooser. */
const KEEP_MS = 10 * 60_000;

/**
 * Keeps the return path through a Google sign-in, which comes back to the home page. A sign-in
 * with no return path clears any older one, so it can't send the person somewhere later.
 */
export function rememberAfterSignIn(path: string | undefined) {
  try {
    if (path) sessionStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode: the person lands on the home page */
  }
}

/** Drops the kept return path: sign-in finished another way, or Google sign-in failed. */
export function forgetAfterSignIn() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
}

/** The kept return path, once, if it was kept in the last few minutes. */
export function takeAfterSignIn(): string | undefined {
  try {
    const value = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!value) return undefined;
    const kept = JSON.parse(value) as { path?: unknown; at?: unknown };
    if (typeof kept.at !== "number" || Date.now() - kept.at > KEEP_MS || Date.now() < kept.at) {
      return undefined;
    }
    return safeRedirect(kept.path);
  } catch {
    return undefined;
  }
}
