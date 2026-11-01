// Which post sheet is open (create-v3 3.2, 3.3, 3.7): Post options, the Delete sheet or Edit
// caption, for one post, from one surface. Any surface opens them with `openPostOptions`;
// PostActionsHost, mounted once by AppShell and by /videos, draws them. A post that was deleted is
// announced with `postDeleted`, so an open post sheet closes and a grid lets its tile go; a caption
// that was edited with `postEdited`, so every surface holding the post shows the new words.
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { PostSurface, PostTarget } from "./postOptions";

export type PostSheet = {
  sheet: "options" | "delete" | "caption";
  target: PostTarget;
  surface: PostSurface;
};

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

/** Opens Edit caption (from Post options, once it has left). */
export function openEditCaption(target: PostTarget, surface: PostSurface): void {
  set({ sheet: "caption", target, surface });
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

// ---------------------------------------------------------------- edited captions (3.7)

/** What an edit changed: the caption, the title made from it, and when (0025, else absent). */
export type PostPatch = { caption: string; title: string; caption_edited_at?: string | null };

const patches = new Map<string, PostPatch>();
const patchListeners = new Set<() => void>();

/** Tells every surface that `id`'s caption is now `patch` (Edit caption saved). */
export function postEdited(id: string, patch: PostPatch): void {
  const prev = patches.get(id);
  patches.set(id, {
    ...patch,
    // An unchanged save answers no time: an earlier edit's stays.
    caption_edited_at: patch.caption_edited_at ?? prev?.caption_edited_at ?? null,
  });
  patchListeners.forEach((l) => l());
}

/** The latest edit of `id`'s caption, or undefined. */
export function postPatch(id: string): PostPatch | undefined {
  return patches.get(id);
}

function subscribePatches(listener: () => void): () => void {
  patchListeners.add(listener);
  return () => patchListeners.delete(listener);
}

/** `post` with its latest edited caption and title, for a surface that holds the post itself. */
export function usePatched<
  T extends {
    id: string;
    caption?: string | null;
    title?: string;
    caption_edited_at?: string | null;
  },
>(post: T): T {
  const patch = useSyncExternalStore(
    subscribePatches,
    () => postPatch(post.id),
    () => undefined,
  );
  return useMemo(() => withPatch(post, patch), [post, patch]);
}

/** `post` with `patch` over it (pure; usePatched's merge). */
export function withPatch<
  T extends { caption?: string | null; title?: string; caption_edited_at?: string | null },
>(post: T, patch: PostPatch | undefined): T {
  if (!patch) return post;
  return {
    ...post,
    caption: patch.caption,
    title: patch.title,
    ...(patch.caption_edited_at ? { caption_edited_at: patch.caption_edited_at } : {}),
  };
}
