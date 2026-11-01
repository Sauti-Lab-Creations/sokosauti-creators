// Licence v2 (LICENCE-V2.md C1, C3; the owner's model, 30 Oct 2026): no surface tells the creator
// that the brand "keeps a copy" or that its ad is "credited to you". The brand can still run the
// version it approved as its own ad, without the creator's username. The only place v1's words may
// stay is v1's own Accept bullets (ACCEPT_BULLETS.v1), which are what the creator who agreed to v1
// saw, word for word, and what a v1 booking still shows until SokoSauti switches to v2.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../..");
const V1_WORDS = [
  /credited to you/i,
  /keeps a copy for them/i,
  /keeps? (?:the|their|its) copy/i,
  /after you're paid/i,
  /run it as an ad on SokoSauti Creators/i,
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** acceptTerms.ts without v1's own bullets (from `v1: (c) => [` to `v2: (c) => [`). */
function withoutV1Bullets(src: string): string {
  const start = src.indexOf("  v1: (c) => [");
  const end = src.indexOf("  v2: (c) => [");
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return src.slice(0, start) + src.slice(end);
}

describe("licence v2 words", () => {
  it("v1's ad wording is left only in v1's own Accept bullets", () => {
    const found: string[] = [];
    for (const file of sources(join(ROOT, "src"))) {
      const rel = relative(ROOT, file);
      let src = readFileSync(file, "utf8");
      if (rel === "src/lib/collab/acceptTerms.ts") src = withoutV1Bullets(src);
      for (const re of V1_WORDS) {
        const m = re.exec(src);
        if (m) found.push(`${rel}: ${m[0]}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("v1's Accept bullets still carry v1's words (a version is never reworded)", () => {
    const src = readFileSync(join(ROOT, "src/lib/collab/acceptTerms.ts"), "utf8");
    const v1 = src.slice(src.indexOf("  v1: (c) => ["), src.indexOf("  v2: (c) => ["));
    expect(v1).toContain("SokoSauti keeps a copy for them");
    expect(v1).toContain("credited to you");
  });
});
