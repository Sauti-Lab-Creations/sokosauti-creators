// FEED_FRAMES off is the rollback to each surface's old rule (create-v3 0.6): the composer's reel
// note and the full preview's pill are the old ones, since Home then has no Full chip, and the
// whole-photo rules of 30 Oct 2026 stand down (every photo fills its box, a Reel's stage is Home's).
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../../src/components/create/flags", async (load) => ({
  ...(await load<typeof import("../../src/components/create/flags")>()),
  FEED_FRAMES: false,
}));

const { t } = await import("../../src/components/create/copy");
const { stageNotes } = await import("../../src/lib/create/validatePicked");
const { FullPreview } = await import("../../src/components/create/FullPreview");
const { ME, draft, photo, video } = await import("./fixtures");
const { photoFit, viewFit } = await import("../../src/lib/media/frames");
const { stageFit, stageRatio } = await import("../../src/components/create/composerLogic");
const { SlideImage } = await import("../../src/components/create/MediaStage");
const { AspectMenu } = await import("../../src/components/create/AdjustLayer");

const tallReel = draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] });

describe("with FEED_FRAMES off", () => {
  it("the tall Reel's note is the old one, with no Full chip to point at", () => {
    expect(stageNotes(tallReel)).toEqual([t("note.reelCrop.legacy")]);
    expect(t("note.reelCrop.legacy")).toBe(
      "The home feed shows a 4:5 crop of your video. Tap to see the full frame.",
    );
  });

  it("the full preview has the one Feed view pill, not Home view and Full frame", () => {
    const html = renderToStaticMarkup(
      createElement(FullPreview, {
        open: true,
        draft: tallReel,
        me: ME,
        slide: 0,
        video: null,
        lowTier: false,
        onClose: () => {},
      }),
    );
    expect(html).toContain(`aria-label="${t("preview.feedView.a11y")}"`);
    expect(html).toContain(">Feed view<");
    expect(html).not.toContain(t("preview.homeView"));
    expect(html).not.toContain(t("preview.fullFrame"));
  });

  it("every photo fills its box and a Reel's stage is Home's card, as before the no-crop rule", () => {
    const tall = photo({ width: 1080, height: 1920 });
    expect(photoFit("original", tall, 0.8)).toBe("cover");
    expect(viewFit(9 / 16, 0.8)).toBe("cover");
    expect(stageFit("Reel")).toBe("cover");
    expect(stageRatio(tallReel)).toBe(0.8);
    const html = renderToStaticMarkup(
      createElement(SlideImage, {
        photo: tall,
        draft: draft({ media: [tall], aspect: "original" }),
        ratio: 0.8,
      }),
    );
    expect(html).not.toContain("<canvas");
  });

  it("the aspect menu's Original line is the old one: with the flag off, Original can cut", () => {
    // The menu places itself from the viewport while rendering.
    const g = globalThis as { window?: unknown };
    g.window = { innerWidth: 390, innerHeight: 844 };
    let html: string;
    try {
      html = renderToStaticMarkup(
        createElement(AspectMenu, {
          open: true,
          aspect: "original",
          anchor: { x: 10, y: 10, w: 0, h: 0 },
          lowTier: true,
          onPick: () => {},
          onClose: () => {},
        }),
      );
    } finally {
      delete g.window;
    }
    expect(html.replace(/&#x27;/g, "'")).toContain(t("aspect.orig.sub.legacy"));
    expect(t("aspect.orig.sub.legacy")).toBe("Your photo's own shape, within Home's limits");
    expect(html).not.toContain("unless you crop it");
    expect(html).not.toContain("nothing cut");
  });
});
