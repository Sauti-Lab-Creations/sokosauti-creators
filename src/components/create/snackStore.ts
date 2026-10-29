// The root snackbar's store (spec S17): one at a time, a new one replaces the old, 4 s on screen
// (6 s with an action). RootSnackbar.tsx renders it; the upload feedback outside the composer (the
// first-post sheet's "Link copied", for example) shows one with `showSnack`. Not `sonner`: the
// flow never uses toasts.
import { useSyncExternalStore } from "react";

/** How long a snackbar stays. */
export const SNACK_MS = 4000;
/** How long a snackbar with an action stays. */
export const SNACK_ACTION_MS = 6000;

export type SnackAction = { label: string; run: () => void };

export type Snack = { id: number; text: string; action: SnackAction | null };

let current: Snack | null = null;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function set(next: Snack | null) {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  current = next;
  if (next) {
    const ms = next.action ? SNACK_ACTION_MS : SNACK_MS;
    timer = setTimeout(() => dismissSnack(next.id), ms);
  }
  listeners.forEach((l) => l());
}

/** Shows `text` (and an action, such as Undo), replacing any snackbar on screen. Returns its id. */
export function showSnack(text: string, action?: SnackAction): number {
  const snack: Snack = { id: ++seq, text, action: action ?? null };
  set(snack);
  return snack.id;
}

/** Hides the snackbar: the one with `id`, or whichever is on screen. */
export function dismissSnack(id?: number): void {
  if (!current || (id !== undefined && current.id !== id)) return;
  set(null);
}

/** Runs the snackbar's action once and hides it. */
export function runSnackAction(id: number): void {
  const snack = current;
  if (!snack || snack.id !== id || !snack.action) return;
  set(null);
  snack.action.run();
}

export function getSnack(): Snack | null {
  return current;
}

export function subscribeSnack(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The snackbar on screen, or null. */
export function useSnack(): Snack | null {
  return useSyncExternalStore(subscribeSnack, getSnack, () => null);
}
