// The copy modules (spec 3 conventions): every `t("key", vars)` used in the create flow and upload
// code exists in the right module's English strings, with exactly the placeholders the string has.
// Calls are found by reading the source, so a new screen is checked the moment it uses a key.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createCopy, fill, placeholders } from "../../src/components/create/copy";
import { uploadCopy } from "../../src/components/upload/copy";
import { postsCopy } from "../../src/components/posts/copy";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DIRS = [
  "src/components/create",
  "src/components/upload",
  "src/components/posts",
  "src/components/videos",
  "src/components/reels",
  "src/lib/create",
  "src/lib/upload",
  "src/routes",
];
/** Post surfaces outside those folders that use a copy module. */
const FILES = [
  "src/components/ContentCard.tsx",
  "src/components/PostDetailSheet.tsx",
  "src/components/FeedPost.tsx",
  "src/components/VideoNormalizerWorker.tsx",
  "src/lib/bookedPostCopy.ts",
];
const MODULES = {
  create: createCopy.en as Record<string, string>,
  upload: uploadCopy.en as Record<string, string>,
  posts: postsCopy.en as Record<string, string>,
};
type Module = keyof typeof MODULES;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Which copy module an import specifier names, from the importing file's folder. */
function moduleOf(spec: string, file: string): Module | null {
  if (spec === "@/components/create/copy") return "create";
  if (spec === "@/components/upload/copy") return "upload";
  if (spec === "@/components/posts/copy") return "posts";
  if (spec === "./copy") {
    if (file.includes("/components/create/")) return "create";
    if (file.includes("/components/upload/")) return "upload";
    if (file.includes("/components/posts/")) return "posts";
  }
  return null;
}

/** The local names bound to each module's `t` in a file (`t`, or `t as tu`). */
function translators(source: string, file: string): Map<string, Module> {
  const out = new Map<string, Module>();
  if (file.endsWith("/components/create/copy.ts")) out.set("t", "create");
  if (file.endsWith("/components/upload/copy.ts")) out.set("t", "upload");
  if (file.endsWith("/components/posts/copy.ts")) out.set("t", "posts");
  for (const m of source.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    const mod = moduleOf(m[2], file);
    if (!mod) continue;
    for (const part of m[1].split(",")) {
      const named = part.trim().match(/^t(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
      if (named) out.set(named[1] ?? "t", mod);
    }
  }
  return out;
}

/** The text of a balanced `{...}` starting at `start`, or null. Strings are skipped over. */
function objectAt(src: string, start: number): string | null {
  if (src[start] !== "{") return null;
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") {
      depth--;
      if (depth === 0) return src.slice(start + 1, i);
    }
  }
  return null;
}

/** The property names of an object literal's body, or null when it spreads something. */
function propNames(body: string): string[] | null {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    cur += c;
    if (quote) {
      if (c === "\\") cur += body[++i] ?? "";
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if ("{([".includes(c)) depth++;
    else if ("})]".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      parts.push(cur.slice(0, -1));
      cur = "";
    }
  }
  parts.push(cur);
  const names: string[] = [];
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    if (p.startsWith("...")) return null;
    const m = p.match(/^(?:([A-Za-z_$][\w$]*)|["']([^"']+)["'])\s*(?::|$)/);
    if (!m) return null;
    names.push(m[1] ?? m[2]);
  }
  return names;
}

type Call = {
  file: string;
  module: Module;
  key: string;
  /** null: no second argument; "unknown": not an object literal. */
  vars: string[] | null | "unknown";
};

function findCalls(): Call[] {
  const calls: Call[] = [];
  const paths = [
    ...DIRS.flatMap((dir) => sourceFiles(join(ROOT, dir))),
    ...FILES.map((f) => join(ROOT, f)),
  ];
  for (const path of paths) {
    const file = relative(ROOT, path).replaceAll("\\", "/");
    // Comment lines are not code (the copy modules' own notes quote `t("...")`).
    const source = readFileSync(path, "utf8")
      .split("\n")
      .map((line) => (/^\s*(\/\/|\/\*|\*)/.test(line) ? "" : line))
      .join("\n");
    for (const [name, module] of translators(source, `/${file}`)) {
      const re = new RegExp(`(?<![\\w$.])${name.replace("$", "\\$")}\\(\\s*(["'])([^"']+)\\1`, "g");
      for (const m of source.matchAll(re)) {
        let i = (m.index ?? 0) + m[0].length;
        while (/\s/.test(source[i])) i++;
        let vars: Call["vars"] = null;
        if (source[i] === ",") {
          i++;
          while (/\s/.test(source[i])) i++;
          if (source[i] === ")") vars = null;
          else {
            const body = objectAt(source, i);
            vars = body === null ? "unknown" : (propNames(body) ?? "unknown");
          }
        }
        calls.push({ file, module, key: m[2], vars });
      }
    }
  }
  return calls;
}

const CALLS = findCalls();

describe("copy keys in use", () => {
  it("finds the calls in both copy modules", () => {
    expect(CALLS.filter((c) => c.module === "create").length).toBeGreaterThan(40);
    expect(CALLS.filter((c) => c.module === "upload").length).toBeGreaterThan(40);
  });

  it("every key exists in its module", () => {
    const missing = CALLS.filter((c) => !(c.key in MODULES[c.module])).map(
      (c) => `${c.file}: ${c.module} ${c.key}`,
    );
    expect(missing).toEqual([]);
  });

  it("every call passes exactly the placeholders its string has", () => {
    const wrong = CALLS.flatMap((c) => {
      const text = MODULES[c.module][c.key];
      if (text === undefined || c.vars === "unknown") return [];
      const want = [...new Set(placeholders(text))].sort();
      const got = [...new Set(c.vars ?? [])].sort();
      return JSON.stringify(want) === JSON.stringify(got)
        ? []
        : [`${c.file}: ${c.key} wants {${want.join(", ")}} but gets {${got.join(", ")}}`];
    });
    expect(wrong).toEqual([]);
  });
});

describe("the strings", () => {
  const all = [
    ...Object.entries(MODULES.create),
    ...Object.entries(MODULES.upload),
    ...Object.entries(MODULES.posts),
  ];

  it("have no em-dash asides", () => {
    expect(all.filter(([, text]) => text.includes("—")).map(([k]) => k)).toEqual([]);
  });

  it("use simple {name} placeholders only", () => {
    const odd = all.filter(([, text]) => /\{(?!\w+\})/.test(text)).map(([k]) => k);
    expect(odd).toEqual([]);
  });

  it("are shaped { en, sw }: English shown, Swahili drafts waiting for the translator", () => {
    expect(Object.keys(createCopy)).toEqual(["en", "sw"]);
    expect(Object.keys(uploadCopy)).toEqual(["en", "sw"]);
    expect(Object.keys(postsCopy)).toEqual(["en", "sw"]);
  });

  it("Swahili drafts for Trim and Sound name English keys, with the same placeholders", () => {
    const wrong = (
      [
        [createCopy.sw ?? {}, MODULES.create],
        [uploadCopy.sw ?? {}, MODULES.upload],
      ] as const
    ).flatMap(([sw, en]) =>
      Object.entries(sw).flatMap(([key, text]) => {
        if (!(key in en)) return [`${key}: no English line`];
        const want = [...new Set(placeholders(en[key]!))].sort().join(",");
        const got = [...new Set(placeholders(text ?? ""))].sort().join(",");
        if (!text?.trim() || text.includes("—")) return [`${key}: empty or an em dash`];
        return want === got ? [] : [`${key}: {${got}} for {${want}}`];
      }),
    );
    expect(wrong).toEqual([]);
    // Every v3b Trim and Sound line has a draft (spec 8.1 and 8.2 mark them [sw]).
    const v3b = Object.keys(MODULES.create).filter((k) =>
      /^(trim\.|sound\.|tools\.(trim|sound|fewer)|edit\.tab\.(trim|sound)|edit\.title\.(reel|video)|stage\.muted|data\.line\.about)/.test(
        k,
      ),
    );
    expect(v3b.length).toBeGreaterThan(30);
    expect(v3b.filter((k) => !(k in (createCopy.sw ?? {})))).toEqual([]);
    const upload = [
      "row.preparing.video",
      "err.edit_failed.title",
      "err.edit_failed.body",
      "err.edit_space",
    ];
    expect(upload.filter((k) => !(k in (uploadCopy.sw ?? {})))).toEqual([]);
  });

  it("keep the spec's Trim and Sound wording (create-v3 8.1 and 8.2)", () => {
    expect(MODULES.create["trim.range"]).toBe("{start} – {end} · {length} selected");
    expect(MODULES.create["trim.snapped"]).toBe("Starts at {time}, the nearest clean cut.");
    // No kind has a length limit (owner, 1 Nov 2026): "Trim to 1:30" and the 90 s cap are gone.
    for (const gone of [
      "trim.reelMax",
      "note.trimToReel",
      "note.trimToReel.a11y",
      "note.trimmedReel",
      "type.reel.trim",
      "type.reel.trim.a11y",
    ]) {
      expect(gone in MODULES.create).toBe(false);
    }
    expect(MODULES.create["tools.fewer.title"]).toBe("Video tools on this phone");
    expect(MODULES.create["sound.off"]).toBe("Your video posts with no sound.");
    expect(MODULES.upload["row.preparing.video"]).toBe("Preparing video · {n}%");
    expect(MODULES.upload["err.edit_space"]).toBe(
      "Not enough space on your phone to prepare this video. Free up {size} and try again.",
    );
  });

  it("Swahili drafts name English keys, with the same placeholders, and cover Edit caption", () => {
    const sw = postsCopy.sw ?? {};
    const en = MODULES.posts;
    const wrong = Object.entries(sw).flatMap(([key, text]) => {
      if (!(key in en)) return [`${key}: no English line`];
      const want = [...new Set(placeholders(en[key]!))].sort().join(",");
      const got = [...new Set(placeholders(text ?? ""))].sort().join(",");
      return want === got ? [] : [`${key}: {${got}} for {${want}}`];
    });
    expect(wrong).toEqual([]);
    const captionKeys = Object.keys(en).filter((k) => k.startsWith("caption."));
    expect(captionKeys.length).toBeGreaterThan(10);
    expect(captionKeys.filter((k) => !(k in sw))).toEqual([]);
    expect(Object.values(sw).filter((text) => !text?.trim() || text.includes("—"))).toEqual([]);
  });

  it("each Swahili draft is for a key that exists, with the same placeholders", () => {
    const wrong = (
      [
        [createCopy.sw ?? {}, MODULES.create],
        [uploadCopy.sw ?? {}, MODULES.upload],
        [postsCopy.sw ?? {}, MODULES.posts],
      ] as Array<[Record<string, string | undefined>, Record<string, string>]>
    ).flatMap(([sw, en]) =>
      Object.entries(sw).flatMap(([key, text]) => {
        if (!(key in en)) return [`${key}: no English`];
        const want = [...new Set(placeholders(en[key]!))].sort().join();
        const got = [...new Set(placeholders(text ?? ""))].sort().join();
        if (!text?.trim() || text.includes("—")) return [`${key}: empty or em-dash`];
        return want === got ? [] : [`${key}: {${got}} but English has {${want}}`];
      }),
    );
    expect(wrong).toEqual([]);
  });

  it("fill formats numbers for en-KE and leaves unknown placeholders", () => {
    expect(fill("{n} of {total}", { n: 1812, total: 12.44 })).toBe("1,812 of 12.4");
    expect(fill("Hi {name}", {})).toBe("Hi {name}");
  });

  it("keep the spec's wording for the screens other agents build", () => {
    expect(MODULES.create["launcher.upload.sub"]).toBe("Photos or a video from your phone");
    expect(MODULES.create["discard.keep"]).toBe("Keep editing");
    expect(MODULES.upload["pill.posting"]).toBe("Posting · {pct}%");
    expect(MODULES.upload["fail.susp.body"]).toBe(
      "Your account is suspended. If you think this is a mistake, email support@sokosauti.com.",
    );
  });

  it("keep the normaliser's wording (create-v3 8.4)", () => {
    expect(MODULES.upload["norm.own"]).toBe("Getting your video ready to play smoothly · {n}%");
    expect(MODULES.upload["norm.pause"]).toBe("Pause");
    expect(MODULES.upload["norm.community.title"]).toBe("Helping a video play smoothly");
    expect(MODULES.upload["norm.community.body"]).toBe(
      "Re-encoding another creator's video so it plays without stutter · {n}%",
    );
    // The lines without a number are the same words.
    expect(MODULES.upload["norm.own"].startsWith(MODULES.upload["norm.own.noPct"] + " · ")).toBe(
      true,
    );
    expect(
      MODULES.upload["norm.community.body"].startsWith(
        MODULES.upload["norm.community.body.noPct"] + " · ",
      ),
    ).toBe(true);
  });
});
