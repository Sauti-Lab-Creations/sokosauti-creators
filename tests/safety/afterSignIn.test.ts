// The return path after sign-in must stay on creators.sokosauti.com (src/lib/afterSignIn.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetAfterSignIn,
  rememberAfterSignIn,
  safeRedirect,
  takeAfterSignIn,
} from "../../src/lib/afterSignIn";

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
      // Dot segments collapse when resolved, leaving a protocol-relative path.
      "/.//evil.example",
      "/%2e%2e//evil.example/x",
      "/%2E//evil.example",
      "/a/..//evil.example",
      "/a/b/../..//evil.example",
      "/./%2e/..//evil.example",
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

describe("the return path kept through Google sign-in", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-29T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is given back once", () => {
    rememberAfterSignIn("/admin/reports?report=abc");
    expect(takeAfterSignIn()).toBe("/admin/reports?report=abc");
    expect(takeAfterSignIn()).toBeUndefined();
  });

  it("expires after ten minutes", () => {
    rememberAfterSignIn("/admin/reports?report=abc");
    vi.advanceTimersByTime(10 * 60_000 + 1);
    expect(takeAfterSignIn()).toBeUndefined();
  });

  it("is cleared by a sign-in without one, and by forgetAfterSignIn", () => {
    rememberAfterSignIn("/admin/reports?report=abc");
    rememberAfterSignIn(undefined);
    expect(takeAfterSignIn()).toBeUndefined();
    rememberAfterSignIn("/admin/reports?report=abc");
    forgetAfterSignIn();
    expect(takeAfterSignIn()).toBeUndefined();
  });

  it("is checked again when taken, and ignores old or unreadable values", () => {
    sessionStorage.setItem(
      "sokosauti.afterSignIn",
      JSON.stringify({ path: "/.//evil.example", at: Date.now() }),
    );
    expect(takeAfterSignIn()).toBeUndefined();
    sessionStorage.setItem("sokosauti.afterSignIn", "/admin/reports");
    expect(takeAfterSignIn()).toBeUndefined();
    sessionStorage.setItem("sokosauti.afterSignIn", JSON.stringify({ path: "/admin/reports" }));
    expect(takeAfterSignIn()).toBeUndefined();
  });
});
