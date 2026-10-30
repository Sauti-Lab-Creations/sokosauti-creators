// Which of the creator's own posts the background normaliser is working on, and how to stop it
// (create-v3 3.5 item 3): a post deleted mid-encode stops the encode and its download first, so no
// normalised copy is uploaded for a post that is gone. VideoNormalizerWorker sets it in own mode.
//
// It also holds what the normaliser shows (create-v3 4, NORMALIZER_QUIET): the worker runs in
// AppShell on every page, and only /account's row and /collaborations' card draw it, from here.
// Pause stops the attempt and keeps the normaliser off for the rest of this session.
import { sameProgress, type NormProgress } from "./normalizeProgress";

type Current = { postId: string; abort: () => void };

let current: Current | null = null;

/** The worker started (a post id and its stop) or finished (null) its own-mode work. */
export function setNormalizerCurrent(next: Current | null): void {
  current = next;
}

/** The post the normaliser is working on in own mode, or null. */
export function normalizerCurrentPostId(): string | null {
  return current?.postId ?? null;
}

/** Stops the normaliser when it is working on `postId`. Returns whether it was. */
export function abortNormalizerFor(postId: string): boolean {
  if (!current || current.postId !== postId) return false;
  const { abort } = current;
  current = null;
  try {
    abort();
  } catch {
    // Already stopped.
  }
  return true;
}

// ---- What the normaliser shows ----

/** The attempt under way: whose video (the creator's own, or another creator's) and how far. */
export type NormalizerStatus = { mode: "own" | "community"; progress: NormProgress };

let status: NormalizerStatus | null = null;
const listeners = new Set<() => void>();

/** The worker's attempt moved on (null: none under way). Listeners hear only real changes. */
export function setNormalizerStatus(next: NormalizerStatus | null): void {
  const same =
    next === status ||
    (next !== null &&
      status !== null &&
      next.mode === status.mode &&
      sameProgress(next.progress, status.progress));
  if (same) return;
  status = next;
  listeners.forEach((l) => l());
}

export function normalizerStatus(): NormalizerStatus | null {
  return status;
}

export function subscribeNormalizerStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** sessionStorage: the creator tapped Pause, so the normaliser stays off in this tab. */
export const NORMALIZER_PAUSED_KEY = "sokosauti.normalizer.paused";

let paused = false;

/**
 * Pause (`norm.pause`): stops the attempt under way without counting a failure (the stop is an
 * AbortError) and keeps the normaliser off for this session.
 */
export function pauseNormalizer(): void {
  paused = true;
  try {
    sessionStorage.setItem(NORMALIZER_PAUSED_KEY, "1");
  } catch {
    // Storage blocked: paused until the app reloads.
  }
  const c = current;
  current = null;
  try {
    c?.abort();
  } catch {
    // Already stopped.
  }
  setNormalizerStatus(null);
}

/** Whether the creator paused the normaliser in this session. */
export function normalizerPaused(): boolean {
  if (paused) return true;
  try {
    return sessionStorage.getItem(NORMALIZER_PAUSED_KEY) === "1";
  } catch {
    return false;
  }
}
