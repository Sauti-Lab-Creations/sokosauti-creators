// The composer's background work, as hooks: the booking check when a booking's composer opens
// (S5-g), the video's default cover and the cover capture after the cover picker (5.3, S8), and
// the page around the composer while it is open (the viewport meta, `--kb`, the keyboard state,
// the action bar's height and the connection). Each sends the machine its result as a view edit,
// so nothing here makes the draft dirty.
import { useEffect, useRef, useState, type RefObject } from "react";
import { resizeContentWithKeyboard, trackKeyboardInset } from "@/lib/android/viewportWidget";
import { frameAt, frameLuma, pickCoverTime } from "@/lib/create/cover";
import { rangeSampleTimes } from "@/lib/create/videoEdit";
import { connection, readConnection, type ConnectionInfo } from "@/lib/upload/netPolicy";
import { keyboardOpen } from "./composerLogic";
import { seekFrame, whenVideoReady } from "./composerHooks";
import { dispatchCreate, getCreateFlow } from "./createStore";
import type { Draft, Layer } from "./types";

/**
 * Asks once whether a booking can take a delivery (checkDeliverable) when its composer opens, and
 * puts the answer in the draft. `live`: the store is composing (the machine takes edits). A failed
 * call leaves "unknown": the upload checks again before any byte is sent.
 */
export function usePreflight(draft: Draft | null, live: boolean): void {
  const known = useRef<{ bookingId: string; value: Draft["preflight"] } | null>(null);
  const bookingId = draft?.collab?.bookingId ?? null;
  const now = draft?.preflight ?? "unknown";
  useEffect(() => {
    if (!bookingId || !live) return;
    const k = known.current;
    if (k?.bookingId === bookingId) {
      // Answered while a picker was open over the composer: applied now.
      if (k.value !== "unknown" && now === "unknown") {
        dispatchCreate({ type: "EDIT", patch: { preflight: k.value }, view: true });
      }
      return;
    }
    known.current = { bookingId, value: "unknown" };
    import("@/lib/collab.functions")
      .then(({ checkDeliverable }) => checkDeliverable({ data: { bookingId } }))
      .then((res) => {
        const value: Draft["preflight"] = res.ok ? "ok" : { blocked: res.reason };
        known.current = { bookingId, value };
        const cur = getCreateFlow();
        if (
          cur.s === "composing" &&
          cur.draft.collab?.bookingId === bookingId &&
          cur.draft.preflight === "unknown"
        ) {
          dispatchCreate({ type: "EDIT", patch: { preflight: value }, view: true });
        }
      })
      .catch(() => {
        // Unknown stays unknown.
      });
  }, [bookingId, live, now]);
}

/**
 * The default cover (5.3): the brightest of the 10%, 30% and 50% samples that isn't black, captured
 * at full size; null when no frame could be captured (the upload then makes the branded
 * placeholder). As cover.ts's chooseDefaultCover, with each seek settled by `seekFrame`. With a
 * trim (create-v3 5.7) the samples are 10 %, 30 % and 50 % of the range, so the cover is inside it.
 */
async function defaultCover(
  video: HTMLVideoElement,
  range: { start: number; end: number },
): Promise<{ at: number; blob: Blob } | null> {
  try {
    const samples: { t: number; luma: number }[] = [];
    const times = rangeSampleTimes(range);
    for (const t of times) {
      await seekFrame(video, t);
      try {
        samples.push({ t, luma: frameLuma(video) });
      } catch {
        // An unreadable sample just doesn't count.
      }
    }
    const lit = pickCoverTime(samples, range.end - range.start);
    // No sample lit: the middle sample of the range (pickCoverTime's fallback is the clip's).
    const at = samples.some((s) => s.t === lit) ? lit : times[2];
    await seekFrame(video, at);
    return { at, blob: await frameAt(video, at) };
  } catch {
    return null;
  }
}

/**
 * The video's cover, made with the flow's one <video>: the default once the clip is read, and the
 * full-size capture of the creator's choice once the cover picker closes ("If capture fails, keep
 * the previous cover"). One job at a time.
 * - `preparing`: a cover is owed or being made (Post waits, the cover picker and preview wait).
 * - `making`: the default is being made (the stage shows its skeleton over the video).
 * - `coverUrl`: the current cover as an image, while there is one.
 */
export function useVideoCover(input: {
  video: HTMLVideoElement | null;
  draft: Draft | null;
  live: boolean;
  layer: Layer | null;
}): { preparing: boolean; making: boolean; coverUrl: string | null } {
  const { video, draft, live, layer } = input;
  const clip = draft?.media[0]?.type === "video" ? draft.media[0] : null;
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const [working, setWorking] = useState(0);
  // Which time each cover blob shows, so a new choice is captured once.
  const blobTimes = useRef(new WeakMap<Blob, number>());
  const chain = useRef<Promise<void>>(Promise.resolve());
  if (draft?.coverBlob && !blobTimes.current.has(draft.coverBlob)) {
    blobTimes.current.set(draft.coverBlob, draft.coverAt ?? 0);
  }
  const coverAt = draft?.coverAt ?? null;
  const coverBlob = draft?.coverBlob ?? null;
  const draftId = draft?.id ?? null;
  const clipKey = clip?.previewable ? clip.key : null;
  const clipDuration = clip?.duration ?? null;
  const trimStart = draft?.trim?.start ?? null;
  const trimEnd = draft?.trim?.end ?? null;
  // The default waits while the Edit layer has the video (a trim that moved the cover out of the
  // range is given a new one when the layer closes).
  const needsDefault =
    live &&
    !!clipKey &&
    !coverBlob &&
    coverAt === null &&
    layer !== "edit" &&
    !failed.has(trimStart === null ? clipKey : `${clipKey}:${trimStart}-${trimEnd}`);
  const needsCapture =
    live &&
    !!clipKey &&
    layer !== "cover" &&
    coverAt !== null &&
    (coverBlob ? blobTimes.current.get(coverBlob) !== coverAt : true) &&
    !failed.has(`${clipKey}@${coverAt}`);

  useEffect(() => {
    if (!video || !clipKey || !draftId || (!needsDefault && !needsCapture)) return;
    let cancelled = false;
    const still = () => {
      const cur = getCreateFlow();
      return (
        !cancelled &&
        cur.s === "composing" &&
        cur.draft.id === draftId &&
        cur.draft.media[0]?.key === clipKey
      );
    };
    setWorking((n) => n + 1);
    const job = async () => {
      if (!still()) return;
      video.pause();
      await whenVideoReady(video);
      if (needsDefault) {
        const duration = clipDuration ?? (Number.isFinite(video.duration) ? video.duration : null);
        const range =
          trimStart !== null && trimEnd !== null
            ? { start: trimStart, end: trimEnd }
            : duration
              ? { start: 0, end: duration }
              : null;
        const res = range ? await defaultCover(video, range) : null;
        if (!still()) return;
        if (res) {
          blobTimes.current.set(res.blob, res.at);
          dispatchCreate({
            type: "EDIT",
            patch: { coverAt: res.at, coverBlob: res.blob },
            view: true,
          });
        } else {
          // No frame: the upload makes the branded placeholder instead.
          const key = trimStart === null ? clipKey : `${clipKey}:${trimStart}-${trimEnd}`;
          setFailed((s) => new Set(s).add(key));
        }
        return;
      }
      if (coverAt === null) return;
      try {
        await seekFrame(video, coverAt);
        const blob = await frameAt(video, coverAt);
        if (!still()) return;
        blobTimes.current.set(blob, coverAt);
        dispatchCreate({ type: "EDIT", patch: { coverBlob: blob }, view: true });
      } catch {
        if (!still()) return;
        // Capture failed: the previous cover stays.
        setFailed((s) => new Set(s).add(`${clipKey}@${coverAt}`));
        const prev = coverBlob ? (blobTimes.current.get(coverBlob) ?? null) : null;
        dispatchCreate({ type: "EDIT", patch: { coverAt: prev }, view: true });
      }
    };
    chain.current = chain.current
      .then(job)
      .catch(() => {})
      .finally(() => setWorking((n) => n - 1));
    return () => {
      cancelled = true;
    };
  }, [
    video,
    clipKey,
    draftId,
    needsDefault,
    needsCapture,
    coverAt,
    coverBlob,
    clipDuration,
    trimStart,
    trimEnd,
  ]);

  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!coverBlob) {
      setCoverUrl(null);
      return;
    }
    const url = URL.createObjectURL(coverBlob);
    setCoverUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [coverBlob]);

  return {
    preparing: needsDefault || needsCapture || working > 0,
    making: needsDefault || (working > 0 && !coverBlob),
    coverUrl,
  };
}

/** The action bar's height, on <html> while the composer is open (both snackbars sit above it). */
export const BAR_HEIGHT_VAR = "--create-bar-h";

/**
 * The page around the open composer (spec 2.5 and S5 item 9): the viewport meta gains
 * interactive-widget=resizes-content (D6), and on <html> `--kb` follows the keyboard as the
 * fallback and `--create-bar-h` holds the action bar's height, so the action bar, the composer's
 * snackbar and the root one (RootSnackbar) all read them. Both are removed when the composer goes.
 * Returns whether the keyboard is open and the current connection (the data line).
 */
export function useComposerPage(barRef: RefObject<HTMLElement | null>): {
  kbOpen: boolean;
  conn: ConnectionInfo;
} {
  const [kbOpen, setKbOpen] = useState(false);
  const [conn, setConn] = useState(readConnection);

  useEffect(() => resizeContentWithKeyboard(), []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    return trackKeyboardInset(window, document.documentElement);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    let base = window.innerHeight;
    const update = () => {
      base = Math.max(base, window.innerHeight);
      setKbOpen(
        keyboardOpen({
          layoutHeight: window.innerHeight,
          visualHeight: vv?.height ?? window.innerHeight,
          baseLayoutHeight: base,
        }),
      );
    };
    update();
    vv?.addEventListener("resize", update);
    window.addEventListener("resize", update);
    return () => {
      vv?.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof document === "undefined") return;
    const html = document.documentElement;
    const set = () => html.style.setProperty(BAR_HEIGHT_VAR, `${bar.offsetHeight}px`);
    set();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    ro?.observe(bar);
    return () => {
      ro?.disconnect();
      html.style.removeProperty(BAR_HEIGHT_VAR);
    };
  }, [barRef]);

  useEffect(() => {
    const c = connection();
    if (!c) return;
    const onChange = () => setConn(readConnection());
    c.addEventListener("change", onChange);
    return () => c.removeEventListener("change", onChange);
  }, []);

  return { kbOpen, conn };
}
