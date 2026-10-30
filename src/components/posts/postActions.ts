// Which post sheet is open (create-v3 3.2, 3.3): Post options, or the Delete sheet, for one post,
// from one surface. Any surface opens them with `openPostOptions`; PostActionsHost, mounted once by
// AppShell and by /videos, draws them. A post that was deleted is announced with `postDeleted`, so
// an open post sheet closes and a grid lets its tile go.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { PostSurface, PostTarget } from "./postOptions";

export type PostSheet = { sheet: "options" | "delete"; target: PostTarget; surface: PostSurface };

let open: PostSheet | null = null;
const listeners = new Set<() => void>();
const deletedListeners = new Set<(id: string) => void>();

function set(next: PostSheet | null) {
  open = next;
  listeners.forEach((l) => l());
}

/** Opens Post options for one of the creator's own posts. */
export function openPostOptions(target: PostTarget, surface: PostSurface): void {
  set({ sheet: "options", target, surface });
}

/** Opens the Delete sheet (from Post options, once it has left). */
export function openDeleteSheet(target: PostTarget, surface: PostSurface): void {
  set({ sheet: "delete", target, surface });
}

/** Closes whichever sheet is open. */
export function closePostSheet(): void {
  if (open) set(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The open post sheet, or null. */
export function usePostSheet(): PostSheet | null {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
}

/** Tells every surface that `id` was deleted (or was already gone). */
export function postDeleted(id: string): void {
  deletedListeners.forEach((l) => l(id));
}

/** Calls `listener` with the id of each post deleted from now on. */
export function onPostDeleted(listener: (id: string) => void): () => void {
  deletedListeners.add(listener);
  return () => deletedListeners.delete(listener);
}

/** Calls `run` once `id` is deleted: an open post sheet closes itself (3.5 item 4). */
export function useWhenDeleted(id: string, run: () => void): void {
  const ref = useRef(run);
  useEffect(() => {
    ref.current = run;
  });
  useEffect(
    () =>
      onPostDeleted((gone) => {
        if (gone === id) ref.current();
      }),
    [id],
  );
}
