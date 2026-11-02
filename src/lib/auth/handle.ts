/** A username's length, as `checkHandleAvailable` and the profile row accept it. */
export const HANDLE_MIN = 3;
export const HANDLE_MAX = 24;

/** The username as typed, cleaned on every keystroke: no leading "@", lower case, a-z 0-9 _, 24 at most. */
export function normalizeHandle(value: string): string {
  return value
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, HANDLE_MAX);
}

/** The two names offered when a username is taken: `<base>1` and `<base>_ke`, each 24 at most. */
export function suggestHandles(base: string): string[] {
  const clean = normalizeHandle(base);
  if (clean.length < HANDLE_MIN) return [];
  return ["1", "_ke"].map((suffix) => clean.slice(0, HANDLE_MAX - suffix.length) + suffix);
}

/**
 * The suggestions that are free, each checked with the same availability call the field uses: at
 * most two calls per taken answer, in parallel. A failed check leaves that name out.
 */
export async function freeHandles(
  base: string,
  isFree: (handle: string) => Promise<boolean>,
): Promise<string[]> {
  const names = suggestHandles(base);
  const answers = await Promise.all(names.map((h) => isFree(h).catch(() => false)));
  return names.filter((_, i) => answers[i]);
}

/** How long an availability answer is reused (a tapped suggestion fills the field as available). */
export const AVAILABILITY_TTL_MS = 30_000;

/**
 * Remembers availability answers for 30 s, so a suggestion checked a moment ago isn't asked again
 * when it's tapped. `fresh` skips the memory (the re-check just before the account is created).
 */
export function availabilityMemo(
  check: (handle: string) => Promise<boolean>,
  now: () => number = Date.now,
) {
  const seen = new Map<string, { free: boolean; at: number }>();
  return {
    async isFree(handle: string, fresh = false): Promise<boolean> {
      const hit = seen.get(handle);
      if (!fresh && hit && now() - hit.at < AVAILABILITY_TTL_MS) return hit.free;
      const free = await check(handle);
      seen.set(handle, { free, at: now() });
      return free;
    },
    /** A remembered answer still within 30 s, or undefined. */
    peek(handle: string): boolean | undefined {
      const hit = seen.get(handle);
      return hit && now() - hit.at < AVAILABILITY_TTL_MS ? hit.free : undefined;
    },
  };
}
