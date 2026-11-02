import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { escapeLike } from "../../src/lib/likeEscape";

// creators-social SPEC §4.7 (MAP 4.3 gap 4): `ilike` treats `_` and `%` as wildcards, so "ian_x"
// was "taken" when "ianax" existed and a sign-in by such a name could match two rows. The value is
// escaped before every username lookup in checkHandleAvailable and unifiedSignIn.

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${path}`, import.meta.url)), "utf8");

describe("escapeLike", () => {
  it("escapes _, % and the backslash, and leaves everything else", () => {
    expect(escapeLike("ian_x")).toBe("ian\\_x");
    expect(escapeLike("50%")).toBe("50\\%");
    expect(escapeLike("a\\b")).toBe("a\\\\b");
    expect(escapeLike("__")).toBe("\\_\\_");
    expect(escapeLike("iam.ian-01")).toBe("iam.ian-01");
  });
});

describe("username lookups by ilike", () => {
  const lookups = (src: string) =>
    [...src.matchAll(/\.ilike\(\s*"handle",\s*([^)]*\)?)\s*\)/g)].map((m) => m[1]);

  it("checkHandleAvailable escapes the handle", () => {
    const src = read("lib/posts.functions.ts");
    const fn = src.slice(src.indexOf("export const checkHandleAvailable"));
    const body = fn.slice(0, fn.indexOf("\nexport "));
    const calls = lookups(body);
    expect(calls).toEqual(["escapeLike(data.handle)"]);
  });

  it("unifiedSignIn escapes the identifier and the brand username in all three lookups", () => {
    const src = read("lib/brand-auth.functions.ts");
    const calls = lookups(src);
    expect(calls).toHaveLength(3);
    for (const call of calls) expect(call).toMatch(/^escapeLike\((identifier|brandUsername)\)$/);
  });
});
