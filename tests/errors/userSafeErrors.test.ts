// The pin for "Errors users see" (AGENTS.md; user-safe-errors POLICY 5B.3 to 5B.5): no screen, copy
// module or sentence we throw names a supplier, a setting or a status code, no screen shows an
// error's own text, no server code turns a database or provider message into an error, and the two
// text boxes whose overflow used to surface zod's issue list are capped at their schema's limit.
//
// It reads the source as text, like tests/vocabulary: comments are stripped, string literals inside
// logging calls and imports are skipped (the log is where the technical cause belongs), and what is
// left of the string literals and JSX text is checked. Every allowance names its file, what it
// allows and why; an allowance that no longer matches anything fails (no stale allowances).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "../../src");

const SUPPLIER =
  /\b(Resend|Supabase|Postgres(?:QL)?|PostgREST|OpenSMS|Infobip|Cloudflare|Turnstile|Lovable|OpenAI|Gemini|Anthropic|Claude|Higgsfield|ElevenLabs|Firecrawl|Deno|Vercel|Paystack)\b|Edge Function/;
const SECRET =
  /\b[A-Z][A-Z0-9]*_(?:API_)?(?:KEY|SECRET|TOKEN)S?\b|SERVICE_ROLE|\bAPI key\b|server secrets?/;
// The policy's `${…status…}` is narrowed to a response's status: a variable named `status` here is a
// word already ("Approved · preparing your payout") or a class-name switch, never an HTTP code.
const STATUS =
  /\((?:[1-5]\d\d)\)|Request failed with status|Email provider error|\bHTTP \$\{|\$\{[^}]*\b(?:res|resp|response)\??\.status\b[^}]*\}/;
const WORDS: Array<[string, RegExp]> = [
  ["supplier", SUPPLIER],
  ["secret", SECRET],
  ["status", STATUS],
];

// ------------------------------------------------------------------ reading the source

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const rel = (path: string) => relative(SRC, path).replaceAll("\\", "/");
const ALL = walk(SRC).map(rel);
const read = (file: string) => readFileSync(join(SRC, file), "utf8");

type Literal = { start: number; end: number; text: string };
type Parsed = { code: string; literals: Literal[]; lineOf: (index: number) => number };

/**
 * The source with comments blanked (same length, so indexes and lines hold) and its string
 * literals ("…", '…', `…`; a template's ${…} is kept in its text).
 */
function parse(source: string): Parsed {
  const out = source.split("");
  const literals: Literal[] = [];
  let i = 0;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  while (i < source.length) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? source.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let depth = 0;
      while (j < source.length) {
        const d = source[j]!;
        if (d === "\\") {
          j += 2;
          continue;
        }
        if (c === "`" && d === "$" && source[j + 1] === "{") {
          depth++;
          j += 2;
          continue;
        }
        if (c === "`" && depth > 0 && d === "}") {
          depth--;
          j++;
          continue;
        }
        if (d === c && depth === 0) break;
        if (c !== "`" && d === "\n") break;
        j++;
      }
      literals.push({ start: i, end: j + 1, text: source.slice(i + 1, j) });
      i = j + 1;
    } else {
      i++;
    }
  }
  const starts = [0];
  for (let k = 0; k < source.length; k++) if (source[k] === "\n") starts.push(k + 1);
  const lineOf = (index: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  return { code: out.join(""), literals, lineOf };
}

/** Index spans of logging calls, imports and re-exports: their strings are for the log or the bundler. */
function quietSpans(p: Parsed): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const m of p.code.matchAll(/\bconsole\.(?:error|warn|log|info|debug)\s*\(/g)) {
    let depth = 0;
    let k = m.index! + m[0].length - 1;
    for (; k < p.code.length; k++) {
      const inLiteral = p.literals.find((l) => l.start <= k && k < l.end);
      if (inLiteral) {
        k = inLiteral.end - 1;
        continue;
      }
      if (p.code[k] === "(") depth++;
      else if (p.code[k] === ")" && --depth === 0) break;
    }
    spans.push([m.index!, k]);
  }
  for (const m of p.code.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*["'][^"']*["'];?/gm)) {
    spans.push([m.index!, m.index! + m[0].length]);
  }
  for (const m of p.code.matchAll(/\bimport\s*\(\s*["'][^"']*["']\s*\)/g)) {
    spans.push([m.index!, m.index! + m[0].length]);
  }
  return spans;
}

type Text = { file: string; line: number; text: string };

/** The string literals and JSX text a person may read in a file. */
function readable(file: string): Text[] {
  const p = parse(read(file));
  const quiet = quietSpans(p);
  const loud = (i: number) => !quiet.some(([a, b]) => a <= i && i <= b);
  const out: Text[] = p.literals
    .filter((l) => loud(l.start))
    .map((l) => ({ file, line: p.lineOf(l.start), text: l.text }));
  if (file.endsWith(".tsx")) {
    for (const m of p.code.matchAll(/>([^<>{}=;"]*[A-Za-z][^<>{}=;"]*)</g)) {
      out.push({ file, line: p.lineOf(m.index!), text: m[1]! });
    }
  }
  return out;
}

/** The classes that extend UserFacingError: their sentences cross to the browser as written. */
const SUBCLASSES = /new (?:AccountDeletionError|ReportError|BookingRefusal)\(/g;

/** The index of the `)` that closes the call whose `(` is at `open`, skipping string literals. */
function closeOf(p: Parsed, open: number): number {
  let depth = 0;
  for (let k = open; k < p.code.length; k++) {
    const inLiteral = p.literals.find((l) => l.start <= k && k < l.end);
    if (inLiteral) {
      k = inLiteral.end - 1;
      continue;
    }
    if (p.code[k] === "(") depth++;
    else if (p.code[k] === ")" && --depth === 0) return k;
  }
  return p.code.length;
}

/**
 * The literal arguments, and named string constants, of every `new UserFacingError(` in a file,
 * and every sentence inside a subclass's call (AccountDeletionError takes a status first, and a
 * refusal's words are often a ternary).
 */
function ourSentences(file: string, constants: Map<string, string>): Text[] {
  const source = read(file);
  const p = parse(source);
  const out: Text[] = [];
  for (const m of p.code.matchAll(/new UserFacingError\(\s*/g)) {
    const at = m.index! + m[0].length;
    const literal = p.literals.find((l) => l.start === at);
    if (literal) {
      out.push({ file, line: p.lineOf(at), text: literal.text });
      continue;
    }
    const name = /^([A-Z][A-Z0-9_]*)\b/.exec(p.code.slice(at))?.[1];
    const value = name ? constants.get(name) : undefined;
    if (value !== undefined) out.push({ file, line: p.lineOf(at), text: value });
  }
  for (const m of p.code.matchAll(SUBCLASSES)) {
    const open = m.index! + m[0].length - 1;
    const close = closeOf(p, open);
    for (const l of p.literals) {
      if (l.start > open && l.end <= close && !/^[a-z_]+$/.test(l.text)) {
        out.push({ file, line: p.lineOf(l.start), text: l.text });
      }
    }
    for (const c of p.code.slice(open, close).matchAll(/\b([A-Z][A-Z0-9_]{2,})\b/g)) {
      const value = constants.get(c[1]!);
      if (value !== undefined) out.push({ file, line: p.lineOf(open), text: value });
    }
  }
  return out;
}

/** Every literal inside the object literal of `const NAME = {` / `NAME: Record<…> = {`. */
function mapSentences(file: string, name: string): Text[] {
  const p = parse(read(file));
  const m = new RegExp(`\\bconst ${name}\\b[^=]*=\\s*\\{`).exec(p.code);
  if (!m) return [];
  let depth = 0;
  let end = m.index + m[0].length - 1;
  for (; end < p.code.length; end++) {
    if (p.code[end] === "{") depth++;
    else if (p.code[end] === "}" && --depth === 0) break;
  }
  return p.literals
    .filter((l) => l.start > m.index && l.end <= end)
    .filter((l) => !/^[a-z_]+$/.test(l.text)) // keys written as strings
    .map((l) => ({ file, line: p.lineOf(l.start), text: l.text }));
}

/** `const NAME = "…"` (or a template without ${…}) across src/lib. */
function stringConstants(): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of ALL.filter((f) => f.startsWith("lib/"))) {
    const p = parse(read(file));
    for (const m of p.code.matchAll(/\bconst ([A-Z][A-Z0-9_]*)\s*(?::\s*string\s*)?=\s*/g)) {
      const literal = p.literals.find((l) => l.start === m.index! + m[0].length);
      if (literal && !literal.text.includes("${")) out.set(m[1]!, literal.text);
    }
  }
  return out;
}

// ------------------------------------------------------------------ what is checked

const isClientFile = (f: string) =>
  (f.startsWith("components/") && !f.startsWith("components/ui/")) ||
  f.startsWith("hooks/") ||
  (f.startsWith("routes/") && f.endsWith(".tsx") && !f.startsWith("routes/lovable/"));

const isServerFile = (f: string) =>
  /\.(server|functions)\.ts$/.test(f) || (f.startsWith("routes/api/") && f.endsWith(".ts"));

/** The places that hold the sentences of the app's own errors (5B.3). */
const SENTENCE_MAPS: Array<[string, string]> = [
  ["lib/payout.server.ts", "FRIENDLY"],
  ["lib/payout.server.ts", "RECIPIENT_WORDS"],
  ["lib/collab.server.ts", "RELAY_WORDS"],
  ["lib/booked-posts.server.ts", "REFUSAL_MESSAGE"],
  ["lib/posts.shared.ts", "DELETE_ERROR_MESSAGE"],
  ["lib/billing.functions.ts", "REJECTED_MESSAGES"],
  ["lib/userFacingError.ts", "en"],
];

type Allow = { file: RegExp; match: RegExp; why: string };

const ALLOW: Allow[] = [
  {
    file: /^(routes\/billing\.tsx|components\/billing\/|hooks\/usePaystackCheckout\.ts|lib\/billing\/)/,
    match: /Paystack/,
    why: "the checkout the person opened is Paystack's (policy R2, D1 default); never in payout files",
  },
  {
    file: /^lib\/billing\.functions\.ts$/,
    match: /^Couldn't open Paystack checkout\. Please try again\.$/,
    why: "C51: names the checkout the person opened (D1 default keeps it)",
  },
  {
    file: /^components\/collab\/PayoutAccount\.tsx$/,
    match: /^\s*by Paystack\.\s*$/,
    why: "says who emails the payout receipt; informational, not a failure (D1 default keeps it)",
  },
  {
    file: /^components\/collab\/escrow\.tsx$/,
    match: /Paystack/,
    why: "the money timeline says the brand paid by Paystack (D1 default: 'paid by Paystack')",
  },
  {
    file: /^(routes\/(privacy|terms|child-safety|delete-account)\.tsx|components\/account\/DeleteAccountPage\.tsx|components\/legal\/)/,
    match: /./,
    why: "legal pages disclose the sub-processors (policy R2)",
  },
  {
    file: /^components\/VideoNormalizerWorker\.tsx$/,
    match: /^fetch \$\{resp\.status\}$/,
    why: "the background normaliser only logs its errors (console.error), it never shows them",
  },
];

function hitsOf(texts: Text[]) {
  const hits: Array<Text & { kind: string }> = [];
  for (const t of texts) {
    for (const [kind, re] of WORDS) if (re.test(t.text)) hits.push({ ...t, kind });
  }
  return hits;
}

describe("words (5B.3): no supplier, setting or status in what people read", () => {
  const constants = stringConstants();
  const screens = ALL.filter(isClientFile).flatMap(readable);
  const copy = ALL.filter((f) => f.endsWith("/copy.ts")).flatMap(readable);
  const thrown = ALL.filter((f) => f.startsWith("lib/") || f.startsWith("components/")).flatMap(
    (f) => ourSentences(f, constants),
  );
  const maps = SENTENCE_MAPS.flatMap(([file, name]) => mapSentences(file, name));
  const hits = hitsOf([...screens, ...copy, ...thrown, ...maps]);
  const used = new Set<Allow>();
  const left = hits.filter((h) => {
    const allow = ALLOW.find((a) => a.file.test(h.file) && a.match.test(h.text));
    if (allow) used.add(allow);
    return !allow;
  });

  it("finds the sentences it checks", () => {
    expect(thrown.length).toBeGreaterThan(80);
    expect(maps.length).toBeGreaterThan(25);
    expect(screens.length).toBeGreaterThan(1000);
  });

  it("has no hit outside the allow-list", () => {
    expect(
      left.map((h) => `${h.file}:${h.line} [${h.kind}] ${h.text.trim().slice(0, 100)}`),
    ).toEqual([]);
  });

  it("has no stale allowance", () => {
    expect(ALLOW.filter((a) => !used.has(a)).map((a) => a.why)).toEqual([]);
  });

  // Owner decision D1 (default): checkout files may name Paystack as the checkout the person
  // opened, never to explain a refusal, a wait or a failed change (C38, C51).
  it("names Paystack in a failure only for the checkout the person opened (D1)", () => {
    const CHECKOUT = ALLOW[0]!.file;
    const FAILURE =
      /\b(?:couldn't|could not|didn't|did not|hasn't|has not|wasn't|was not|isn't|failed|refused|try again)\b/i;
    const KEEP = new Set([
      "Couldn't open Paystack checkout. Please try again.",
      "Paystack didn't load. Please try again.",
    ]);
    const files = ALL.filter((f) => CHECKOUT.test(f) || f === "lib/billing.functions.ts");
    const texts = [...files.flatMap(readable), ...thrown, ...maps];
    const seen = texts.filter((t) => /Paystack/.test(t.text) && FAILURE.test(t.text));
    expect(new Set(seen.map((t) => t.text.trim()))).toEqual(KEEP);
    // A kept sentence is one the person actually reads: thrown as our own sentence, so
    // userFacingMessage shows it rather than the caller's fallback.
    const shown = ourSentences("hooks/usePaystackCheckout.ts", constants).map((t) => t.text);
    expect(shown).toContain("Paystack didn't load. Please try again.");
  });
});

describe("passthrough (5B.4): no screen shows an error's own text", () => {
  const CLIENT: RegExp[] = [
    /toast(?:\.error)?\([^)]*\b(?:e|err|error|ex)\??\.message/,
    /(?:description|title)\s*:\s*[^,}\n]*\b(?:e|err|error|ex|\w+Error)\??\.message\b/,
    /\{\s*\(?\s*(?:e|err|error|[\w.]+\.error)(?:\s+as\s+Error\))?\s*\)?\??\.message\s*\}/,
    /set(?:Error|Notice|Err)\([^)]*\.message\b/,
    /`[^`]*\$\{\s*(?:e|err|error)\??\.message\s*\}/,
    /String\((?:e|err|error)\)/,
    /\?\s*(?:e|err|error|[\w.]+\.error)\??\.message\s*:/,
  ];
  const SERVER: RegExp[] = [
    /throw new Error\(\s*(?:e|err|error|\w+Err(?:or)?)\??\.message\)/,
    /throw new Error\(`[^`]*\$\{[^}]*\.message/,
    /error\s*:\s*(?:e|err|error)\??\.message\b/,
  ];
  /** Moderator code after requireModerator (policy R5) may keep detail; none needs it today. */
  const STAFF = /^lib\/reports\./;
  /** Each names its file, what it allows and why; a stale one fails. */
  const PASS_ALLOW: Allow[] = [
    {
      file: /^routes\/__root\.tsx$/,
      match: /String\(error\)/,
      why: "wraps a thrown non-Error for the console and the error reporter; the page shows fixed words",
    },
  ];
  const used = new Set<Allow>();
  const allowed = (hit: string) => {
    const allow = PASS_ALLOW.find((a) => a.file.test(hit.split(":")[0]!) && a.match.test(hit));
    if (allow) used.add(allow);
    return !!allow;
  };

  const scan = (files: string[], patterns: RegExp[]) =>
    files.flatMap((file) => {
      const p = parse(read(file));
      const code = p.code;
      return patterns.flatMap((re) =>
        [...code.matchAll(new RegExp(re.source, "g"))].map(
          (m) => `${file}:${p.lineOf(m.index!)} ${m[0].slice(0, 90)}`,
        ),
      );
    });

  it("client files read errors through userFacingMessage", () => {
    expect(scan(ALL.filter(isClientFile), CLIENT).filter((h) => !allowed(h))).toEqual([]);
    expect(PASS_ALLOW.filter((a) => !used.has(a)).map((a) => a.why)).toEqual([]);
  });

  it("server files never make an error, or a JSON body, from a database or provider message", () => {
    expect(
      scan(
        ALL.filter((f) => isServerFile(f) && !STAFF.test(f)),
        SERVER,
      ),
    ).toEqual([]);
  });

  it("the server-function boundary is registered", () => {
    const start = read("start.ts");
    expect(start).toMatch(/functionMiddleware:\s*\[attachSupabaseAuth,\s*sanitizeServerFnErrors\]/);
    expect(start).toMatch(/serializationAdapters:\s*\[userFacingErrorAdapter\]/);
  });
});

describe("inputs (5B.5): a box never takes more than its server accepts", () => {
  it("the comment box and addComment share MAX_COMMENT_LENGTH", () => {
    expect(read("components/CommentsPanel.tsx")).toContain("maxLength={MAX_COMMENT_LENGTH}");
    expect(read("components/PostDetailSheet.tsx")).toContain("maxLength={MAX_COMMENT_LENGTH}");
    expect(read("lib/posts.functions.ts")).toMatch(
      /body: z\.string\(\)\.min\(1\)\.max\(MAX_COMMENT_LENGTH\)/,
    );
  });

  it("the chat box and sendMessage share MAX_MESSAGE_LENGTH", () => {
    expect(read("routes/chat.$conversationId.tsx")).toContain("maxLength={MAX_MESSAGE_LENGTH}");
    expect(read("lib/chat.functions.ts")).toMatch(/\.max\(MAX_MESSAGE_LENGTH\)/);
  });
});
