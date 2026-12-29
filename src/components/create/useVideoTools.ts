// Whether this phone can trim the composer's video (create-v3 5.7, VIDEO_TRIM), asked once per
// clip: the tools row then offers Trim and Sound, or leaves them out and offers the "Why are some
// video tools missing?" sheet with the reason. The cheap checks (type, OPFS, space) run at once;
// the worker opens the file in idle time.
import { useEffect, useState } from "react";
import { track } from "@/lib/analytics/track";
import {
  videoEditPrecheck,
  videoEditSupport,
  type EditReason,
  type VideoFacts,
} from "@/lib/create/videoEdit";
import { EDIT_TOOLS, VIDEO_TRIM } from "./flags";
import type { PickedVideo } from "./types";

/**
 * How long the tools row holds while the check runs: nothing in it is tappable yet, so Cover and
 * Preview never move under a finger when Trim and Sound arrive in front of them. After this, Cover
 * and Preview take their places (Trim's and Sound's slots stay held until the answer).
 */
export const TOOLS_HOLD_MS = 1500;

export type VideoTools =
  /** VIDEO_TRIM off, no video, or a video this phone can't show: the row is Cover and Preview. */
  | { state: "off" }
  /**
   * Still asking: the cheap checks passed (or haven't answered yet) and the worker is opening the
   * file. `hold`: the first TOOLS_HOLD_MS, when the row offers nothing to tap.
   */
  | { state: "checking"; hold: boolean }
  | { state: "ok"; facts: VideoFacts }
  /** Left out, with the Info button's reason (`need`: bytes to free for lowSpace). */
  | { state: "missing"; reason: EditReason; need?: number };

/** Waits for the phone to be idle (or 1.5 s) before reading the file. */
function whenIdle(run: () => void): () => void {
  const w = typeof window === "undefined" ? null : window;
  if (w && "requestIdleCallback" in w) {
    const id = w.requestIdleCallback(run, { timeout: 1500 });
    return () => w.cancelIdleCallback(id);
  }
  const timer = setTimeout(run, 300);
  return () => clearTimeout(timer);
}

/** The video tools for `clip`, the composer's video (a booking's card keeps no clip since 1 Nov 2026). */
export function useVideoTools(clip: PickedVideo | null): VideoTools {
  const usable = VIDEO_TRIM && EDIT_TOOLS && !!clip && clip.previewable;
  const [result, setResult] = useState<{ key: string; tools: VideoTools } | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  const key = usable && clip ? clip.key : null;
  const file = usable && clip ? clip.file : null;
  const mime = clip?.mime ?? "";

  useEffect(() => {
    if (!key || !file) return;
    let live = true;
    let cancelIdle = () => {};
    const hold = setTimeout(() => {
      if (live) setHeld(key);
    }, TOOLS_HOLD_MS);
    const answer = (tools: VideoTools, result: string) => {
      if (!live) return;
      clearTimeout(hold);
      track("video_edit_support", { result });
      setResult({ key, tools });
    };
    void videoEditPrecheck(file, mime).then((early) => {
      if (!live) return;
      if (early) {
        answer(
          { state: "missing", reason: early.reason, ...(early.need ? { need: early.need } : {}) },
          early.reason,
        );
        return;
      }
      cancelIdle = whenIdle(() => {
        void videoEditSupport(file, mime).then((s) =>
          answer(
            s.ok
              ? { state: "ok", facts: s.facts }
              : { state: "missing", reason: s.reason, ...(s.need ? { need: s.need } : {}) },
            s.ok ? "ok" : s.reason,
          ),
        );
      });
    });
    return () => {
      live = false;
      clearTimeout(hold);
      cancelIdle();
    };
  }, [key, file, mime]);

  if (!key) return { state: "off" };
  if (result?.key === key) return result.tools;
  return { state: "checking", hold: held !== key };
}
