// Whether home's posting row is on screen: the pill shows only when it isn't (spec S14), and the
// handoff flies to the row when it is (S12). The row reports itself from an IntersectionObserver.
import { useSyncExternalStore } from "react";

let visible = false;
const listeners = new Set<() => void>();

export function setPostingRowVisible(next: boolean): void {
  if (next === visible) return;
  visible = next;
  listeners.forEach((l) => l());
}

export function isPostingRowVisible(): boolean {
  return visible;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePostingRowVisible(): boolean {
  return useSyncExternalStore(subscribe, isPostingRowVisible, () => false);
}
