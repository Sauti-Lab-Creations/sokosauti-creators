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
  return url.pathname + url.search + url.hash;
}

/** Keeps the return path through a Google sign-in, which comes back to the home page. */
export function rememberAfterSignIn(path: string | undefined) {
  if (!path) return;
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    /* private mode: the person lands on the home page */
  }
}

/** The kept return path, once. */
export function takeAfterSignIn(): string | undefined {
  try {
    const value = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return safeRedirect(value);
  } catch {
    return undefined;
  }
}
