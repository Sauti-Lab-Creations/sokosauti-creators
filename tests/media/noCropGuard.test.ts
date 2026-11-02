// Nothing is cut unless the creator chooses to crop (owner, 30 Oct 2026; AGENTS.md "Media frames:
// never cut"), with one exception the owner chose on 1 Nov 2026 ("B Instagram 4:5"): Home's feed
// card fills with the media and trims what is past 4:5 or 1.91:1, the post sheet showing all of it
// (HOME_COVER below). Every surface that draws a post's photo, GIF, Reel or Video takes its box and
// fit from src/lib/media/frames.ts. This guard reads the source tree and fails when media is drawn with
// a cover fit (`object-cover`, `objectFit`, `bg-cover`, `background-size: cover`, a Storage
// `resize=cover`) or a source-rect `drawImage` (a crop on a canvas) anywhere but frames.ts and the
// allow-list below, one reason per entry, so a later change can't bring cropping back quietly. The
// audit behind the list is in the scratchpad's no-crop/AUDIT.md. Avatars and logos (an element that
// names one) and the shadcn kit are outside it: they are never a post's media.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "../../src");
/** The rule itself: it names cover only where the owner chose it. */
const RULE = "lib/media/frames.ts";
/** The shadcn kit: avatars, charts, calendars; no post media. */
const SKIP_DIRS = ["components/ui"];

type Allow = { file: string; match: RegExp; count?: number; reason: string };

/**
 * Every cover fit and source-rect draw that may stay, and why. A new entry needs a reason that
 * fits one of these: the owner's choice, a fill behind a whole photo, a frames.ts fit applied, a
 * small identifying thumbnail beside text (like the profile tile), a read that posts nothing, not
 * a post, or a rollback flag's old surface kept as it was.
 */
/**
 * Home's cover, the one cut on a viewer the owner chose (1 Nov 2026, after #40 reached production,
 * "B Instagram 4:5": "Every card fills the width at Instagram's height, no black space. A tall photo
 * or video shows its middle; the top and bottom are trimmed in the feed only ... Tapping Full or the
 * post shows all of it"): ContentCard's one fit for every Home photo, carousel slide and video, in a
 * card of frames.ts `homeFrame`'s 4:5 to 1.91:1. Grid cards keep contain. Allowed once, by name.
 */
const HOME_COVER: Allow = {
  file: "components/ContentCard.tsx",
  match: /^const singleMediaFit = isFeed \? "object-cover object-center" : "object-contain";$/,
  reason:
    "Home's feed card (owner, 1 Nov 2026, B Instagram 4:5): the media fills its 4:5 to 1.91:1 card, trimmed past it; the post sheet, a tap or Full away, shows all of it. Grid cards contain.",
};

const ALLOW: Allow[] = [
  // ---- the owner's choices ----
  {
    file: "components/posts/PostTile.tsx",
    match: /object-cover object-center/,
    reason: "The profile tile: a 4:5 thumbnail of the cover (OD-1); the post opens whole.",
  },
  HOME_COVER,
  {
    file: "lib/create/compressImage.ts",
    match: /ctx\.drawImage\(source, s\.x, s\.y, s\.w, s\.h, 0, 0, t\.w, t\.h\)/,
    reason:
      "The bake's frame: the creator's own crop, 4:5, 1:1 or the photo's shape within 1 % of R (photoFit); a whole photo passes its full bitmap.",
  },
  // (The blurred fills behind a whole photo, PhotoFill, LocalPhotoFill, SoftFill, the bake's
  // softFill.ts and the grid card's backdrop, went on 1 Nov 2026: the matte is plain black.)
  // ---- frames.ts decides; these only apply its answer ----
  {
    file: "components/create/MediaStage.tsx",
    match: /video\.style\.objectFit = fit/,
    reason:
      "VideoSlot: the fit from stageFrame/stageFit, contain for a Reel and a Video with FEED_FRAMES.",
  },
  {
    file: "components/create/MediaStage.tsx",
    match: /!inBox && "inset-0 h-full w-full object-cover"/,
    reason: "A GIF within 1 % of the stage's box (postedRatio): nothing to cut.",
  },
  {
    file: "components/create/MediaStage.tsx",
    match: /"absolute inset-0 h-full w-full object-cover duration-200 animate-in fade-in-0"/,
    reason: "A photo with no size to place it by (a decoded photo always has one): defensive.",
  },
  {
    file: "components/create/Composer.tsx",
    match: /\.style\.objectFit = fit/,
    count: 2,
    reason:
      "The handoff ghost (and its picture under a vignette): whole when the stage shows photo 1 whole (slideFit), else the frame that fills R.",
  },
  {
    file: "components/create/CoverPicker.tsx",
    match: /fit === "cover" \? "object-cover" : "object-contain"/,
    count: 2,
    reason: "The cover box: contain with FEED_FRAMES (the whole clip); the rollback's stageFit.",
  },
  // ---- the profile tile's preview in the cover picker ----
  {
    file: "components/create/CoverPicker.tsx",
    match: /c\.getContext\("2d"\)\?\.drawImage\(/,
    reason: "ProfileTile: the tile's own 4:5 centred cut, as the profile grid shows it.",
  },
  {
    file: "components/create/CoverPicker.tsx",
    match:
      /<img src=\{coverUrl\} alt="" className="absolute inset-0 h-full w-full object-cover" \/>/,
    reason: "The same tile preview: the cover until the canvas has drawn.",
  },
  // ---- thumbnails: an identifying picture beside text, like the profile tile; the post itself is
  // seen whole on Home, in the sheet or on the stage ----
  {
    file: "components/posts/PostOptionsSheet.tsx",
    match: /shrink-0 bg-surface object-cover object-center/,
    reason: "PostThumb: the 40×50 (Post options) and 48×60 (Delete) cover thumbnail.",
  },
  {
    file: "components/NotificationsSheet.tsx",
    match: /h-10 w-10 rounded-lg object-cover/,
    reason: "A notification's 40 px post thumbnail.",
  },
  {
    file: "components/upload/parts.tsx",
    match: /className="h-full w-full object-cover"/,
    reason:
      "Thumb: the posting job's thumbnail in the pill, the row, the tray, the Live card, the First post sheet and JustPosted's video row.",
  },
  {
    file: "components/create/Composer.tsx",
    match: /h-10 w-8 rounded-\[8px\] object-cover/,
    reason: "The composer header's 32×40 thumbnail once the stage has scrolled away.",
  },
  {
    file: "components/create/ToolsRow.tsx",
    match: /h-\[30px\] w-6 rounded-\[6px\] object-cover/,
    reason: "The Cover tool's 24×30 icon of the chosen cover.",
  },
  {
    file: "components/create/CoverPicker.tsx",
    match: /className="h-full w-full object-cover"/,
    reason:
      "The cover picker's filmstrip: 48×64 frames to scrub by; the frame shows whole in the box above.",
  },
  {
    file: "lib/create/cover.ts",
    match:
      /ctx\.drawImage\(video, \(w - sw\) \/ 2, \(h - sh\) \/ 2, sw, sh, 0, 0, c\.width, c\.height\)/,
    reason: "filmstripFrame: the same 48×64 scrubber frames, cover-fit.",
  },
  {
    file: "components/create/edit/TrimPanel.tsx",
    match: /className="h-full w-full object-cover"/,
    reason:
      "Trim's filmstrip (create-v3 5.7): the same 48×64 scrubber frames to find the cut by; the clip shows whole on the canvas above.",
  },
  // ---- reads that post nothing ----
  {
    file: "lib/create/blackGuard.ts",
    match: /canvas\.ctx\.drawImage\(/,
    reason: "looksBlack reads a region to tell a black photo; nothing it draws is posted.",
  },
  {
    file: "lib/create/compressImage.ts",
    match: /back\.ctx\.drawImage\(dst\.ctx\.canvas, mid, mid, 1, 1, 0, 0, 1, 1\)/,
    reason: "The ctx.filter probe reads one pixel back.",
  },
  // ---- not a post ----
  {
    file: "components/chat/StoryRail.tsx",
    match: /className="h-full w-full object-cover"/,
    count: 2,
    reason:
      "A story's 76×104 tray tile (Stories are not posts): its <img> and its <video>'s first frame; the viewer shows it whole.",
  },
  {
    file: "components/chat/StoryComposer.tsx",
    match: /className="h-full w-full object-cover"/,
    count: 2,
    reason:
      "The add-story screen's 26×40 queue thumbnails (an <img> or a <video>'s first frame), identifying thumbnails beside the queue line's words; the pick itself shows whole above them.",
  },
  {
    file: "components/settings/ProfileHero.tsx",
    match: /h-full w-full object-cover transition duration-500/,
    reason: "The profile's banner strip, a cover image by design, not a post.",
  },
  // ---- rollbacks (a flag off), kept as they were ----
  {
    file: "components/CreatePostSheet.tsx",
    match: /object-cover/,
    count: 3,
    reason: "CREATE_V2 off: the old sheet's thumbnail row (112 px and 80 px tiles).",
  },
  {
    file: "components/create/AdjustLayer.tsx",
    match: /className="h-full w-full object-cover"/,
    reason: "EDIT_TOOLS off: the old Adjust layer's 56×70 photo switcher.",
  },
];

/** The cover fits looked for, by name; `objectFit` counts unless it is plainly contain. */
const COVER: Array<{ kind: string; re: RegExp }> = [
  { kind: "object-cover", re: /\bobject-cover\b/g },
  { kind: "objectFit", re: /\bobjectFit\b/g },
  { kind: "bg-cover", re: /\bbg-cover\b/g },
  { kind: "background-size: cover", re: /(?:background-size|backgroundSize)\s*[:=]\s*["']?cover/g },
  { kind: "resize=cover", re: /resize["'\s]*[=,:]\s*["']?cover/g },
];

type Hit = { file: string; line: number; text: string; kind: string };

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(SRC, full);
    if (SKIP_DIRS.some((d) => rel === d || rel.startsWith(`${d}/`))) continue;
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(full);
  }
  return out;
}

const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length;
const lineText = (text: string, at: number) => {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const end = text.indexOf("\n", at);
  return text.slice(start, end === -1 ? undefined : end).trim();
};

/**
 * The JSX element a match sits in (from its `<img`, `<video` or component tag to its `>`), or the
 * line when it isn't inside a tag.
 */
function elementAround(text: string, at: number): string {
  const before = text.slice(Math.max(0, at - 1500), at);
  const tags = [...before.matchAll(/<(?:img|video|canvas|source|[A-Z][A-Za-z]*)\b/g)];
  const last = tags[tags.length - 1];
  if (!last || /[^=]>/.test(before.slice(last.index + 1))) return lineText(text, at);
  const end = /\/>|[^=]>/.exec(text.slice(at));
  return before.slice(last.index) + (end ? text.slice(at, at + end.index + end[0].length) : "");
}

/** An avatar or a logo: a profile picture, never a post's media. */
const isAvatar = (element: string) => /avatar|logo/i.test(element);

/** The number of arguments of the call whose "(" is at `open`; 0 for an empty call. */
function argCount(text: string, open: number): number {
  let depth = 0;
  let args = 1;
  let quote: string | null = null;
  let i = open;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) break;
    } else if (ch === "," && depth === 1) args++;
  }
  const inner = text.slice(open + 1, i).trim();
  // A trailing comma (prettier's, on a call broken over lines) is not an argument.
  return !inner ? 0 : inner.endsWith(",") ? args - 1 : args;
}

function hitsIn(full: string): Hit[] {
  const file = relative(SRC, full);
  const text = readFileSync(full, "utf8");
  const hits: Hit[] = [];
  for (const { kind, re } of COVER) {
    for (const m of text.matchAll(re)) {
      const at = m.index ?? 0;
      const line = lineText(text, at);
      // Prose: a comment that names the fit draws nothing.
      if (/^(\/\/|\/?\*)/.test(line)) continue;
      if (kind === "objectFit" && /contain/.test(line) && !/cover/.test(line)) continue;
      if (isAvatar(elementAround(text, at))) continue;
      hits.push({ file, line: lineOf(text, at), text: line, kind });
    }
  }
  // A nine-argument drawImage draws a source rect: a crop.
  for (const m of text.matchAll(/\bdrawImage\s*\(/g)) {
    const at = m.index ?? 0;
    const open = at + m[0].length - 1;
    if (argCount(text, open) === 9) {
      hits.push({
        file,
        line: lineOf(text, at),
        text: lineText(text, at),
        kind: "drawImage src rect",
      });
    }
  }
  return hits.sort((a, b) => a.line - b.line);
}

describe("no post media is cut outside frames.ts and the allow-list", () => {
  const files = walk(SRC);

  it("scans the app, not an empty tree", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => relative(SRC, f) === RULE)).toBe(true);
    expect(files.some((f) => relative(SRC, f) === "components/ContentCard.tsx")).toBe(true);
  });

  it("every cover fit or source-rect draw is allowed, with its reason", () => {
    const hits = files.filter((f) => relative(SRC, f) !== RULE).flatMap(hitsIn);
    const left = new Set(hits);
    const stale: string[] = [];
    for (const entry of ALLOW) {
      let taken = 0;
      for (const hit of hits) {
        if (taken === (entry.count ?? 1)) break;
        if (hit.file === entry.file && left.has(hit) && entry.match.test(hit.text)) {
          left.delete(hit);
          taken++;
        }
      }
      if (taken < (entry.count ?? 1)) {
        stale.push(`${entry.file} ${entry.match} (matched ${taken}, allows ${entry.count ?? 1})`);
      }
    }
    expect(
      stale,
      "allow-list entries that match nothing any more: remove them, or restore what they named",
    ).toEqual([]);
    const strays = [...left].map((h) => `${h.file}:${h.line} [${h.kind}] ${h.text}`);
    expect(
      strays,
      "media drawn with a cover fit or a source-rect crop outside src/lib/media/frames.ts: take " +
        "the fit from frames.ts (photoFit, viewFit, stageFrame, detailFrame, tileFrame), or add " +
        "an allow-list entry with its reason (see the groups above)",
    ).toEqual([]);
  });

  it("allows Home's cover exactly once, in ContentCard, for the feed only", () => {
    const card = readFileSync(join(SRC, HOME_COVER.file), "utf8");
    const hits = hitsIn(join(SRC, HOME_COVER.file));
    // One cover fit in the card, and it is Home's: grid cards contain.
    expect(hits.map((h) => h.text)).toEqual([
      'const singleMediaFit = isFeed ? "object-cover object-center" : "object-contain";',
    ]);
    expect(card.match(/object-cover/g)).toHaveLength(1);
    // Only one entry names ContentCard: no second Home cover can ride on it.
    expect(ALLOW.filter((a) => a.file === HOME_COVER.file)).toEqual([HOME_COVER]);
    expect(HOME_COVER.count ?? 1).toBe(1);
  });

  it("would refuse any other new cover fit or canvas crop, on Home or elsewhere", () => {
    // The guard's own test, on lines that try: each is a hit no entry for its file allows.
    const tries: Array<[string, string]> = [
      [
        "components/FeedPost.tsx",
        '<img className="h-full w-full object-cover" src={post.cover_url} />',
      ],
      ["components/ContentCard.tsx", '<video style={{ objectFit: "cover" }} />'],
      ["components/ContentCard.tsx", "ctx.drawImage(img, 0, 10, 100, 80, 0, 0, 100, 80);"],
      [
        "components/ContentCard.tsx",
        'const slideFit = isFeed ? "object-cover" : "object-contain";',
      ],
      ["components/PostDetailSheet.tsx", 'className="h-full w-full object-cover object-center"'],
    ];
    for (const [file, text] of tries) {
      const hit =
        COVER.some(({ re }) => new RegExp(re.source).test(text)) || /drawImage\(/.test(text);
      expect(hit, text).toBe(true);
      const allowed = ALLOW.some((a) => a.file === file && a.match.test(text.trim()));
      expect(allowed, `${file}: ${text}`).toBe(false);
    }
  });

  it("a new draft opens at Original, the aspect that cuts nothing", () => {
    const machine = readFileSync(join(SRC, "components/create/createMachine.ts"), "utf8");
    const draft = machine.slice(machine.indexOf("export function newDraft("));
    expect(draft).toMatch(/aspect: "original"/);
    expect(draft).not.toMatch(/aspect: "(4:5|1:1)"/);
  });

  it("Storage thumbnails keep the file's shape", () => {
    const thumb = readFileSync(join(SRC, "lib/media/thumb.ts"), "utf8");
    expect(thumb).toMatch(/searchParams\.set\("resize", "contain"\)/);
  });

  it("the story viewer shows every story whole, its box from storyPlace, on black", () => {
    // creators-social SPEC §8.1 (Q8: whole, until the owner says a trim is ever acceptable): the
    // viewer has no allow-list entry; only the tray tile and the add screen's queue cover.
    const viewer = readFileSync(join(SRC, "components/chat/StoryViewer.tsx"), "utf8");
    expect(viewer).toMatch(/import \{[^}]*\bstoryPlace\b[^}]*\} from "@\/lib\/media\/frames"/);
    expect(viewer).toMatch(/const place = storyPlace\(/);
    expect(viewer).toContain("PHOTO_MATTE");
    expect(viewer).toMatch(/pointer-events-none absolute select-none object-contain/);
    expect(viewer).not.toMatch(/object-cover|objectFit|bg-cover/);
    expect(
      ALLOW.some((a) => a.file.includes("StoryViewer") || a.file.includes("StoryOwnSheets")),
    ).toBe(false);
  });
});
