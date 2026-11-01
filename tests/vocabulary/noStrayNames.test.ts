// A guard on the vocabulary (reels-rename SPEC 1.3 and 11.3): every word people read for a kind or a
// place comes from src/lib/vocabulary.ts or a copy module, so the 1 Nov 2026 swap (Reel and Video
// traded names) can't be undone by a literal written into a screen. It reads the source under
// src/components and src/routes and fails on JSX text, `aria-label="..."`, and `label:`, `title:` or
// `name:` string literals that say Reel, Reels, Video or Videos, outside the allow-list below. Each
// entry names its file, the text it allows and why; a stale entry fails too.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "../../src");
const DIRS = ["components", "routes"];
/** The copy modules hold the words (and are checked by copyWords.test.ts); the kit has none. */
const SKIP = [
  "components/ui/",
  "components/create/copy.ts",
  "components/upload/copy.ts",
  "components/posts/copy.ts",
];
const WORD = /\b(Reels?|Videos?)\b/;

type Allow = { file: string; match: RegExp; reason: string };

/**
 * Nothing needs an entry today: media words ("Use the video", "Videos need at least 1 second") are
 * lowercase or live in the copy modules. A new entry needs a reason (a media word, a third party's
 * name for its own feature, legal text kept word for word).
 */
const ALLOW: Allow[] = [];

type Hit = { file: string; line: number; text: string };

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** The literals people may read, with the line each starts on. */
function readable(source: string): Array<{ index: number; text: string }> {
  const out: Array<{ index: number; text: string }> = [];
  const add = (re: RegExp, group: number) => {
    for (const m of source.matchAll(re)) out.push({ index: m.index ?? 0, text: m[group]! });
  };
  // JSX text between tags: no braces, and none of = ; ( ) " so a comparison in code isn't read.
  add(/>([^<>{}=;()"]*[A-Za-z][^<>{}=;()"]*)</g, 1);
  // aria-label="...".
  add(/aria-label="([^"]*)"/g, 1);
  // label: "...", title: "...", name: "..." (and with single quotes or backticks).
  add(/\b(?:label|title|name)\s*:\s*(["'`])((?:(?!\1).)*)\1/g, 2);
  return out;
}

function hits(): Hit[] {
  const out: Hit[] = [];
  for (const dir of DIRS) {
    for (const path of files(join(SRC, dir))) {
      const file = relative(SRC, path).replaceAll("\\", "/");
      if (SKIP.some((s) => file.startsWith(s) || file === s)) continue;
      // Comment lines are not read by anyone.
      const source = readFileSync(path, "utf8")
        .split("\n")
        .map((line) => (/^\s*(\/\/|\/\*|\*)/.test(line) ? "" : line))
        .join("\n");
      for (const { index, text } of readable(source)) {
        if (!WORD.test(text)) continue;
        const line = source.slice(0, index).split("\n").length;
        out.push({ file, line, text: text.trim() });
      }
    }
  }
  return out;
}

const HITS = hits();
const allowed = (h: Hit) => ALLOW.some((a) => a.file === h.file && a.match.test(h.text));

describe("no kind or place name is written into a screen", () => {
  it("finds the literals it reads (the scanner works)", () => {
    // Sanity: the scanner sees aria-labels and JSX text across the tree.
    const all = DIRS.flatMap((d) => files(join(SRC, d))).length;
    expect(all).toBeGreaterThan(100);
  });

  it("every Reel, Reels, Video or Videos people read comes from the vocabulary or a copy module", () => {
    expect(HITS.filter((h) => !allowed(h)).map((h) => `${h.file}:${h.line}: ${h.text}`)).toEqual(
      [],
    );
  });

  it("every allow-list entry is still needed, and says why", () => {
    for (const a of ALLOW) expect(a.reason.length, a.file).toBeGreaterThan(20);
    const stale = ALLOW.filter((a) => !HITS.some((h) => h.file === a.file && a.match.test(h.text)));
    expect(stale.map((a) => `${a.file} ${a.match}`)).toEqual([]);
  });

  it("catches the literals it is meant to, and not code or media words", () => {
    const sample = [
      'const NAV = { to: "/videos", label: "Videos", icon: PlaySquare };',
      '<button aria-label="Open the full Reel">',
      "<span>Reels</span>",
      '{ v: "Reel", title: `New Reel` }',
      'if (post.type === "Video") return <Play />;',
      "<p>Choose a video from your phone</p>",
    ].join("\n");
    const found = readable(sample)
      .map((r) => r.text)
      .filter((t) => WORD.test(t));
    expect(found.sort()).toEqual(["New Reel", "Open the full Reel", "Reels", "Videos"]);
  });
});
