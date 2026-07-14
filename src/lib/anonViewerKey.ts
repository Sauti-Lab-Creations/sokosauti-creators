// Stable per-browser anon key used to dedupe view counts for signed-out viewers.
const STORAGE_KEY = "ss_anon_viewer_key";

export function getAnonViewerKey(): string {
  if (typeof window === "undefined") return "";
  try {
    let key = window.localStorage.getItem(STORAGE_KEY);
    if (!key) {
      const c: Crypto | undefined = window.crypto;
      key = c && "randomUUID" in c ? c.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
      window.localStorage.setItem(STORAGE_KEY, key);
    }
    return key;
  } catch {
    return "";
  }
}
