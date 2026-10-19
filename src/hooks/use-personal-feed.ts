import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  landingStays,
  onTasteSignal,
  recentTops,
  similarity,
  wasSeen,
  type TastePost,
} from "@/lib/feed-taste";

/**
 * Keeps a ranked feed stable around where the viewer is, while letting
 * everything ahead of them keep changing:
 *  - server refreshes re-rank only the part of the feed the viewer hasn't
 *    reached yet, so nothing jumps under their thumb;
 *  - when a post catches their attention, related unseen posts are pulled up
 *    to just past the frontier, so "more like this" arrives within a scroll.
 *
 * `lookahead` is how many items past the frontier are treated as already
 * on their way into view (and therefore never moved). With
 * `holdUntilInteraction`, refreshes may replace the whole feed until the
 * viewer first scrolls or taps — so the personalised ranking that lands right
 * after page load also decides the top of the feed. The one exception is the
 * card the viewer landed on: if it is new to them and didn't open one of their
 * recent feed loads (see `landingStays`), it stays put, so the first card
 * doesn't swap under their eyes; otherwise it gives way to the ranked top.
 */
export function usePersonalFeed<T extends TastePost>(
  posts: T[],
  {
    lookahead,
    resetKey,
    pull = 4,
    holdUntilInteraction = false,
  }: { lookahead: number; resetKey: string; pull?: number; holdUntilInteraction?: boolean },
) {
  const byId = useMemo(() => new Map(posts.map((p) => [p.id, p])), [posts]);
  const [order, setOrder] = useState<string[]>(() => posts.map((p) => p.id));
  const frontier = useRef(-1);
  const lastReset = useRef(resetKey);
  const interacted = useRef(!holdUntilInteraction);
  const landing = useRef<{ id: string; stays: boolean } | null>(null);
  if (landing.current === null) {
    const first = posts[0];
    landing.current = {
      id: first?.id ?? "",
      stays: !!first && landingStays(first, wasSeen(first.id), recentTops()),
    };
  }

  useEffect(() => {
    if (interacted.current) return;
    const detach = () => {
      window.removeEventListener("scroll", done, true);
      window.removeEventListener("pointerdown", done, true);
    };
    const done = () => {
      interacted.current = true;
      detach();
    };
    window.addEventListener("scroll", done, { capture: true, passive: true });
    window.addEventListener("pointerdown", done, { capture: true, passive: true });
    return detach;
  }, []);

  useEffect(() => {
    if (lastReset.current !== resetKey) {
      lastReset.current = resetKey;
      frontier.current = -1;
      setOrder(posts.map((p) => p.id));
      return;
    }
    setOrder((prev) => {
      let kept: string[];
      if (interacted.current) {
        const keep = Math.min(prev.length, frontier.current + 1 + lookahead);
        kept = prev.slice(0, Math.max(0, keep)).filter((id) => byId.has(id));
      } else {
        const l = landing.current;
        kept = l?.stays && prev[0] === l.id && byId.has(l.id) ? [l.id] : [];
      }
      const keptSet = new Set(kept);
      return [...kept, ...posts.map((p) => p.id).filter((id) => !keptSet.has(id))];
    });
  }, [posts, byId, resetKey, lookahead]);

  const byIdRef = useRef(byId);
  byIdRef.current = byId;

  useEffect(
    () =>
      onTasteSignal(({ postId, weight }) => {
        if (weight < 1.5) return;
        const anchor = byIdRef.current.get(postId);
        if (!anchor) return;
        setOrder((prev) => {
          const start = Math.min(prev.length, frontier.current + 1 + lookahead);
          const tail = prev.slice(start);
          const picked = tail
            .map((id, rank) => {
              const p = byIdRef.current.get(id);
              const s = p && id !== postId && !wasSeen(id) ? similarity(anchor, p) : 0;
              return { id, rank, s };
            })
            .filter((c) => c.s >= 1.5)
            .sort((a, b) => b.s - a.s || a.rank - b.rank)
            .slice(0, pull)
            .sort((a, b) => a.rank - b.rank)
            .map((c) => c.id);
          if (!picked.length) return prev;
          const pickedSet = new Set(picked);
          return [...prev.slice(0, start), ...picked, ...tail.filter((id) => !pickedSet.has(id))];
        });
      }),
    [lookahead, pull],
  );

  /** Tell the feed the viewer has reached (or is about to reach) `index`. */
  const markReached = useCallback((index: number) => {
    if (index > frontier.current) frontier.current = index;
  }, []);

  const items = useMemo(
    () => order.map((id) => byId.get(id)).filter((p): p is T => !!p),
    [order, byId],
  );

  return { items, markReached };
}
