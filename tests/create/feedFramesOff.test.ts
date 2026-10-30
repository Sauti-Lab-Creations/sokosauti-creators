// FEED_FRAMES off is the rollback to each surface's old rule (create-v3 0.6): the composer's reel
// note and the full preview's pill are the old ones, since Home then has no Full chip.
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
const { ME, draft, video } = await import("./fixtures");

const tallReel = draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] });

describe("with FEED_FRAMES off", () => {
  it("the tall Reel's note is the old one, with no Full chip to point at", () => {
    expect(stageNotes(tallReel)).toEqual([t("note.reelCrop.legacy")]);
    expect(t("note.reelCrop.legacy")).toBe(
      "The home feed shows a 4:5 crop of your reel. Tap to see the full frame.",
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
});
