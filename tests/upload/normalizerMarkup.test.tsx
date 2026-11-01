// The quiet normaliser's two places (create-v3 4 item 3), rendered to static markup with the worker's
// status set by hand: /account's own-mode row with Pause, /collaborations' community card, and
// nothing anywhere else (no floating pill).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: { id: "u1" }, loading: false }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/posts.functions", () => ({
  nextUnnormalizedVideo: () => null,
  replaceMyPostMedia: () => null,
  markMyPostNormalized: () => null,
  nextCommunityVideoToNormalize: () => null,
  submitCommunityNormalizedMedia: () => null,
  markCommunityVideoUnprocessable: () => null,
}));
vi.mock("@/lib/collab.functions", () => ({ listBookings: () => null }));
vi.mock("@/components/create/createStore", () => ({
  isUploadBusy: () => false,
  subscribeUploadBusy: () => () => {},
}));

const { NormalizerRow, VideoNormalizerWorker } =
  await import("../../src/components/VideoNormalizerWorker");
const { setNormalizerStatus } = await import("../../src/lib/normalizerCurrent");
const { normProgress } = await import("../../src/lib/normalizeProgress");

const row = () => renderToStaticMarkup(createElement(NormalizerRow));
const card = () => renderToStaticMarkup(createElement(VideoNormalizerWorker, { ui: "card" }));
const silent = () => renderToStaticMarkup(createElement(VideoNormalizerWorker, { ui: "none" }));

afterEach(() => setNormalizerStatus(null));

describe("/account's row (own mode)", () => {
  it("shows the honest percent, Pause, and a status line read in steps of 10", () => {
    setNormalizerStatus({ mode: "own", progress: normProgress("encode", 0.5) });
    const html = row();
    expect(html).toContain("Getting your video ready to play smoothly · 65%");
    expect(html).toContain('role="status"');
    expect(html).toContain(
      '<span class="sr-only">Getting your video ready to play smoothly · 60%</span>',
    );
    expect(html).toMatch(/<button type="button"[^>]*>Pause<\/button>/);
    expect(html).toContain("min-h-14");
    expect(html).toContain("scaleX(0.65)");
  });

  it("before anything is measured: no number, a sliding bar, never 0 %", () => {
    setNormalizerStatus({ mode: "own", progress: normProgress("download", null) });
    const html = row();
    expect(html).toContain("Getting your video ready to play smoothly</span>");
    expect(html).not.toMatch(/\d%/);
    expect(html).toContain("animate-[norm-slide");
  });

  it("is not drawn for another creator's video, or when nothing runs", () => {
    setNormalizerStatus({ mode: "community", progress: normProgress("encode", 0.5) });
    expect(row()).toBe("");
    setNormalizerStatus(null);
    expect(row()).toBe("");
  });
});

describe("/collaborations' card (community mode)", () => {
  it("shows the title and the body with its percent", () => {
    setNormalizerStatus({ mode: "community", progress: normProgress("download", 0.5) });
    const html = card();
    expect(html).toContain("Helping a video play smoothly");
    expect(html).toContain(
      "Re-encoding another creator&#x27;s video so it plays without stutter · 15%",
    );
  });

  it("is not drawn for the creator's own video", () => {
    setNormalizerStatus({ mode: "own", progress: normProgress("download", 0.5) });
    expect(card()).toBe("");
  });
});

describe("every other page", () => {
  it("runs the worker with nothing on screen: no floating pill", () => {
    setNormalizerStatus({ mode: "own", progress: normProgress("encode", 0.5) });
    expect(silent()).toBe("");
    setNormalizerStatus({ mode: "community", progress: normProgress("encode", 0.5) });
    expect(silent()).toBe("");
  });
});
