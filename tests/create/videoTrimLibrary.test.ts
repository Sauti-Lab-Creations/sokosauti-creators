// The video library behind Trim and Sound (create-v3 5.11, VIDEO_TRIM). mediabunny is pinned to one
// exact release, and package.json, bun.lock (what Lovable builds from) and package-lock.json all
// name it with the same integrity; NOTICE and the worker chunk's own notice (MPL-2.0) name it too.
//
// VIDEO_TRIM stays off below 1.62.1. The pin is 1.61.6 because it was the newest release at least
// 14 days old when v3b's PR opened (3 Nov 2026). 1.61.6 builds one object per sample that a track's
// stts box declares whenever the track also has ctts (B-frames, as phone cameras write them), so a
// crafted MP4 claiming 2^31 samples runs the support check out of memory: in Chromium the worker
// and then the composer's page crash, before any time limit could stop it. 1.62.0 clamps the count
// to what stsz and stsc hold, and 1.62.1 fixes lookups in that new code. Moving the pin to 1.62.1 or
// newer (itself at least 14 days old), with the bench, the end-to-end probe and a malformed-file
// case re-run on it, comes before the owner's phone check (D6) and the switch.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VIDEO_TRIM } from "../../src/components/create/flags";

/** The first mediabunny release VIDEO_TRIM may run on. */
const SAFE_FROM = "1.62.1";

const text = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

function semver(v: string): [number, number, number] {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) throw new Error(`Not an exact release: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function atLeast(v: string, min: string): boolean {
  const a = semver(v);
  const b = semver(min);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

const pinned = (JSON.parse(text("package.json")) as { dependencies: Record<string, string> })
  .dependencies.mediabunny;

describe("mediabunny, the library behind Trim and Sound", () => {
  it("is pinned to one exact release", () => {
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("is the same release, with the same integrity, in bun.lock and package-lock.json", () => {
    const bun = /^\s*"mediabunny": \["mediabunny@([^"]+)", "", \{.*\}, "(sha512-[^"]+)"\],$/m.exec(
      text("bun.lock"),
    );
    expect(bun?.[1]).toBe(pinned);
    const lock = JSON.parse(text("package-lock.json")) as {
      packages: Record<string, { version?: string; integrity?: string; dependencies?: object }>;
    };
    expect((lock.packages[""].dependencies as Record<string, string>).mediabunny).toBe(pinned);
    expect(lock.packages["node_modules/mediabunny"]).toMatchObject({
      version: pinned,
      integrity: bun?.[2],
    });
  });

  it(`keeps VIDEO_TRIM off until the pin is ${SAFE_FROM} or newer`, () => {
    expect({
      VIDEO_TRIM,
      mediabunny: pinned,
      safe: !VIDEO_TRIM || atLeast(pinned, SAFE_FROM),
    }).toEqual({ VIDEO_TRIM, mediabunny: pinned, safe: true });
  });

  it("compares releases by number", () => {
    expect(atLeast("1.61.6", SAFE_FROM)).toBe(false);
    expect(atLeast("1.62.0", SAFE_FROM)).toBe(false);
    expect(atLeast("1.62.1", SAFE_FROM)).toBe(true);
    expect(atLeast("1.100.0", SAFE_FROM)).toBe(true);
    expect(atLeast("2.0.0", SAFE_FROM)).toBe(true);
    expect(() => atLeast("^1.62.1", SAFE_FROM)).toThrow();
  });

  it("names the pinned release in NOTICE and in the notice the worker chunk keeps", () => {
    // The build drops every comment, mediabunny's MPL headers included, and the worker chunk is
    // served publicly even while VIDEO_TRIM is off, so the chunk must carry the notice itself: a
    // string assigned on the worker's global, which minifying keeps (a comment or an unused
    // constant would go).
    expect(text("NOTICE")).toContain(`mediabunny ${pinned}\n`);
    const worker = text("src/lib/create/videoEdit.worker.ts");
    const assigned = /^scope\.mediabunnyNotice =\n((?:\s+"[^"]*"(?: \+|;)\n)+)/m.exec(worker);
    expect(assigned).not.toBeNull();
    const notice = [...(assigned?.[1] ?? "").matchAll(/"([^"]*)"/g)].map((m) => m[1]).join("");
    expect(notice).toContain(`mediabunny ${pinned},`);
    expect(notice).toContain("Mozilla Public License 2.0");
    expect(notice).toContain("https://mozilla.org/MPL/2.0/");
    expect(notice).toContain("https://github.com/Vanilagy/mediabunny");
    expect(notice).toContain(`mediabunny@${pinned}.`);
  });
});
