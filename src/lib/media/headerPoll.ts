// A photo's size before its pixels (reels-rename 5.3): Chromium knows an <img>'s natural size as
// soon as the image header arrives, well before the photo has decoded. A Home card reads it once
// per animation frame while its first photo loads, so the card takes its own shape (9:16 for a tall
// photo) before the photo paints, normally while it is still off screen. Pure enough to test with a
// fake clock and frame scheduler (tests/feed/homePhotoCard.test.tsx).

/** The poll gives up after this long (a slow header, a stalled request). */
export const HEADER_POLL_MS = 5000;

type Img = Pick<HTMLImageElement, "naturalWidth" | "naturalHeight" | "complete">;

export type PollEnv = {
  raf: (cb: () => void) => number;
  cancel: (id: number) => void;
  now: () => number;
};

const browserEnv = (): PollEnv => ({
  raf: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
  now: () => performance.now(),
});

/**
 * Calls `onSize(w, h)` once, on the first frame `img` knows its natural size; stops without a call
 * once the image is complete (loaded or broken: its own handlers answer then) or after `limitMs`.
 * Returns the cancel.
 */
export function pollImageSize(
  img: Img,
  onSize: (w: number, h: number) => void,
  env: PollEnv = browserEnv(),
  limitMs = HEADER_POLL_MS,
): () => void {
  const start = env.now();
  let id = 0;
  let done = false;
  const tick = () => {
    if (done) return;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      done = true;
      onSize(img.naturalWidth, img.naturalHeight);
      return;
    }
    if (img.complete || env.now() - start >= limitMs) {
      done = true;
      return;
    }
    id = env.raf(tick);
  };
  id = env.raf(tick);
  return () => {
    done = true;
    env.cancel(id);
  };
}

/** A detached image to read a size from: what `probeImageSize` sets and reads. */
export type ProbeImg = Img & {
  src: string;
  decoding: HTMLImageElement["decoding"];
  onload: ((ev: Event) => unknown) | null;
};

/**
 * Reads the size of the image at `url` without drawing it (a Home video's poster, home-fit): its
 * header, polled like a photo's, and its load, which still answers after the poll gives up at
 * `HEADER_POLL_MS` (a poster that takes longer on a slow network arrives before the video's
 * metadata, and the card takes its shape then rather than when the metadata comes). Calls `onSize`
 * once. Returns the cancel.
 */
export function probeImageSize(
  url: string,
  onSize: (w: number, h: number) => void,
  make: () => ProbeImg = () => new Image(),
  env: PollEnv = browserEnv(),
): () => void {
  const probe = make();
  let done = false;
  let stopPoll = () => {};
  const end = () => {
    done = true;
    stopPoll();
    probe.onload = null;
  };
  const answer = (w: number, h: number) => {
    if (done) return;
    end();
    onSize(w, h);
  };
  probe.decoding = "async";
  probe.onload = () => {
    if (probe.naturalWidth > 0 && probe.naturalHeight > 0)
      answer(probe.naturalWidth, probe.naturalHeight);
  };
  probe.src = url;
  stopPoll = pollImageSize(probe, answer, env);
  return end;
}
