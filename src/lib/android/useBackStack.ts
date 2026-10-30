import { useCallback, useEffect, useRef } from "react";

import {
  createBackStack,
  type BackEvent,
  type BackStack,
  type EntryLayer,
  type SyncOptions,
} from "@/lib/android/backStack";

export interface UseBackStackOptions {
  /**
   * The layers the flow shows, bottom first; [] while it is closed. `launcher` while the launcher
   * is open or sits under the composer, `composer` while the composer is open (or the picker is
   * about to open over it), `guard` while the draft is dirty, then the open in-composer layer.
   */
  layers: readonly EntryLayer[];
  /** The discard sheet is open. */
  discard?: boolean;
  /** A dialog without an entry is open (mixed selection, first-post acknowledgement). */
  dialog?: boolean;
  /** One back closed `e.layer`: send BACK to the flow's machine. */
  onBack: (e: BackEvent) => void;
}

export interface BackStackControls {
  /**
   * Brings history up to `layers` now. Call it inside the tap that opens a layer, right before
   * `input.click()`, so the entry is pushed inside the gesture; the effect would be a frame late.
   * After Post, `sync([])` takes every flow entry off.
   */
  sync: (layers: readonly EntryLayer[], opts?: SyncOptions) => void;
  /** A gesture the window's pointerdown and keydown listeners can't see. */
  gesture: () => void;
  /** The route changed while the flow was open: close it without touching history. */
  forget: () => void;
  /** The flow booted and stays closed: a reloaded page's leftover entries come off. */
  dropStale: () => void;
}

/**
 * Android back for the create flow (src/lib/android/backStack.ts) on this page's history. One stack
 * lives as long as the component; it follows `layers` after every render, listens for popstate and
 * for the touches and keys that allow pushes, and reports each back through `onBack`.
 */
export function useBackStack(o: UseBackStackOptions): BackStackControls {
  const onBackRef = useRef(o.onBack);
  useEffect(() => {
    onBackRef.current = o.onBack;
  });

  const stackRef = useRef<BackStack | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const stack = createBackStack({
      history: window.history,
      target: window,
      onBack: (e) => onBackRef.current(e),
    });
    stackRef.current = stack;
    return () => {
      stack.destroy();
      stackRef.current = null;
    };
  }, []);

  const key = o.layers.join(",");
  const discard = o.discard === true;
  const dialog = o.dialog === true;
  useEffect(() => {
    const layers = key ? (key.split(",") as EntryLayer[]) : [];
    stackRef.current?.sync(layers, { discard, dialog });
  }, [key, discard, dialog]);

  const sync = useCallback((layers: readonly EntryLayer[], opts?: SyncOptions) => {
    stackRef.current?.sync(layers, opts);
  }, []);
  const gesture = useCallback(() => {
    stackRef.current?.gesture();
  }, []);
  const forget = useCallback(() => {
    stackRef.current?.forget();
  }, []);
  const dropStale = useCallback(() => {
    stackRef.current?.dropStale();
  }, []);
  return { sync, gesture, forget, dropStale };
}
