import { describe, expect, it } from "vitest";
import { linkUrl } from "../../src/components/collab/LinksWorkspace";

describe("linkUrl", () => {
  it("reads the url from the relay's link objects", () => {
    expect(
      linkUrl({
        id: "d1",
        url: "https://instagram.com/p/abc",
        status: "submitted",
        submitted_at: "2026-10-20T10:00:00Z",
      }),
    ).toBe("https://instagram.com/p/abc");
  });

  it("still accepts a plain string", () => {
    expect(linkUrl("https://tiktok.com/@me/video/1")).toBe("https://tiktok.com/@me/video/1");
  });
});
