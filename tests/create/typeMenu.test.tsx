// The type menu's rows (reels-rename 3.1 and 3.2): for a video, "Video · Home feed · any length"
// (stored Reel) then "Reel · Reels tab · full screen" (stored Video), never disabled for length,
// then "Choose different media". Rendered to static markup.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createCopy } from "../../src/components/create/copy";
import { TypeMenu } from "../../src/components/create/TypeMenu";
import type { Draft } from "../../src/components/create/types";
import { collab, draft, photo, video } from "./fixtures";

vi.stubGlobal("window", { innerWidth: 390, innerHeight: 844 });

function render(d: Draft): string {
  return renderToStaticMarkup(
    createElement(TypeMenu, {
      open: true,
      draft: d,
      anchor: { top: 56, left: 16, bottom: 104, width: 184 },
      lowTier: true,
      onPick: () => {},
      onReplace: () => {},
      onClose: () => {},
    }),
  );
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("the type menu for a video", () => {
  it("offers Video (Home feed, any length) then Reel (Reels tab, full screen) for a 2:14 clip", () => {
    const html = render(draft({ kind: "Reel", media: [video({ duration: 134 })] }));
    const words = text(html);
    const v = words.indexOf("Video Home feed · any length");
    const r = words.indexOf("Reel Reels tab · full screen");
    expect(v).toBeGreaterThanOrEqual(0);
    expect(r).toBeGreaterThan(v);
    expect(words.indexOf("Choose different media")).toBeGreaterThan(r);
    // Nothing is disabled for length, and nothing says 90 seconds.
    expect(html).not.toMatch(/\bdisabled\b|aria-disabled="true"/);
    expect(words).not.toMatch(/90/);
  });

  it("the disabled line is gone from the copy", () => {
    expect("type.reel.disabled" in createCopy.en).toBe(false);
    expect(createCopy.en["type.reel.sub"]).toBe("Home feed · any length");
    expect(createCopy.en["type.video.sub"]).toBe("Reels tab · full screen");
  });

  it("a booking that takes only one kind offers only that one", () => {
    const c = collab({ contentType: "video", allowedTypes: ["Video"] });
    const words = text(render(draft({ kind: "Video", media: [video()], collab: c })));
    expect(words).toContain("Reel Reels tab · full screen");
    expect(words).not.toContain("Home feed · any length");
  });

  it("photos keep Photo · Home feed · up to 10 photos", () => {
    const words = text(render(draft({ kind: "Photo", media: [photo()] })));
    expect(words).toContain("Photo Home feed · up to 10 photos");
  });
});
