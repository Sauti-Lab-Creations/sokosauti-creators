// Which of the creator's own posts the background normaliser is working on, and how to stop it
// (create-v3 3.5 item 3): a post deleted mid-encode stops the encode and its download first, so no
// normalised copy is uploaded for a post that is gone. VideoNormalizerWorker sets it in own mode.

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
