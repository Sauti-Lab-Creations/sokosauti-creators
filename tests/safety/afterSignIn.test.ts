// The return path after sign-in must stay on creators.sokosauti.com (src/lib/afterSignIn.ts).
import { describe, expect, it } from "vitest";
import { safeRedirect } from "../../src/lib/afterSignIn";

describe("safeRedirect", () => {
  it("keeps a same-site path with its query and hash", () => {
    expect(safeRedirect("/admin/reports?report=abc#x")).toBe("/admin/reports?report=abc#x");
  });

  it("refuses anything that could leave the site", () => {
    for (const v of [
      "//evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "https://evil.example/",
      "javascript:alert(1)",
      "evil.example",
      "",
      null,
      42,
    ]) {
      expect(safeRedirect(v), JSON.stringify(v)).toBeUndefined();
    }
  });

  it("refuses the sign-in page itself, and very long values", () => {
    expect(safeRedirect("/auth?mode=signin")).toBeUndefined();
    expect(safeRedirect(`/${"a".repeat(600)}`)).toBeUndefined();
  });

  it("keeps an encoded slash as part of the path", () => {
    expect(safeRedirect("/%2F/evil.example")).toBe("/%2F/evil.example");
  });
});
