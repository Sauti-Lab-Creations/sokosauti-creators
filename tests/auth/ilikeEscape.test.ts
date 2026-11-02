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

describe("PostgREST's * wildcard never reaches a lookup", () => {
  it("unifiedSignIn looks a username up only when it is made of a handle's characters", () => {
    const src = read("lib/brand-auth.functions.ts");
    const rule = /const HANDLE_LOOKUP = (\/.+\/);/.exec(src)?.[1];
    expect(rule).toBe("/^[a-z0-9_.]{2,40}$/");
    const HANDLE_LOOKUP = /^[a-z0-9_.]{2,40}$/;
    for (const name of ["ia*", "*", "i*n", "ian%", "ian x", "a,b", "(ian)"]) {
      expect(HANDLE_LOOKUP.test(name), name).toBe(false);
    }
    for (const name of ["iam_ian", "nairobithreads", "ian.k", "ab"]) {
      expect(HANDLE_LOOKUP.test(name), name).toBe(true);
    }
    // The lookup by the typed identifier sits behind that test.
    const guard = src.indexOf("HANDLE_LOOKUP.test(identifier)");
    const lookup = src.indexOf('.ilike("handle", escapeLike(identifier))');
    expect(guard).toBeGreaterThan(-1);
    expect(lookup).toBeGreaterThan(guard);
    expect(src.slice(guard, lookup)).not.toContain("}\n\n");
  });

  it("checkHandleAvailable only ever sees letters, numbers and _", () => {
    const src = read("lib/posts.functions.ts");
    const fn = src.slice(src.indexOf("export const checkHandleAvailable"));
    expect(fn.slice(0, 400)).toContain(".regex(/^[a-z0-9_]+$/)");
  });
});
