// Whether this phone can trim the composer's video (create-v3 5.7, VIDEO_TRIM), asked once per
// clip in idle time: the tools row then offers Trim and Sound, or leaves them out and offers the
// "Why are some video tools missing?" sheet with the reason.
import { useEffect, useState } from "react";
import { track } from "@/lib/analytics/track";
import { videoEditSupport, type EditReason, type VideoFacts } from "@/lib/create/videoEdit";
import { EDIT_TOOLS, VIDEO_TRIM } from "./flags";
import type { PickedVideo } from "./types";

export type VideoTools =
  /** VIDEO_TRIM off, no video, or a video this phone can't show: the row is Cover and Preview. */
  | { state: "off" }
  /** Still asking: Cover and Preview for now. */
  | { state: "checking" }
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

/** The video tools for `clip` (the composer's video, or the one a Reel-only booking's card kept). */
export function useVideoTools(clip: PickedVideo | null): VideoTools {
  const usable = VIDEO_TRIM && EDIT_TOOLS && !!clip && clip.previewable;
  const [result, setResult] = useState<{ key: string; tools: VideoTools } | null>(null);
  const key = usable && clip ? clip.key : null;
  const file = usable && clip ? clip.file : null;
  const mime = clip?.mime ?? "";

  useEffect(() => {
    if (!key || !file) return;
    let live = true;
    const cancel = whenIdle(() => {
      void videoEditSupport(file, mime).then((s) => {
        if (!live) return;
        track("video_edit_support", { result: s.ok ? "ok" : s.reason });
        setResult({
          key,
          tools: s.ok
            ? { state: "ok", facts: s.facts }
            : { state: "missing", reason: s.reason, ...(s.need ? { need: s.need } : {}) },
        });
      });
    });
    return () => {
      live = false;
      cancel();
    };
  }, [key, file, mime]);

  if (!key) return { state: "off" };
  return result?.key === key ? result.tools : { state: "checking" };
}
