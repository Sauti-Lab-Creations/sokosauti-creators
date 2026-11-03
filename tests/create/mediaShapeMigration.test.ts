// Contract checks on migration 0025 (posts.media_width, media_height, duration_ms and
// caption_edited_at; create-v3 v3b, 7). The SQL itself runs on a local PostgreSQL in
// scripts/verify-0025; these keep its bookkeeping, its shape and the generated types from drifting.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const MIGRATION = read("drizzle/migrations/0025_posts_media_shape.sql");
const HEADER = MIGRATION.slice(0, MIGRATION.indexOf("\nSET LOCAL lock_timeout"));
/** The migration without its comments. */
const SQL = MIGRATION.split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n");
const JOURNAL = JSON.parse(read("drizzle/migrations/meta/_journal.json")) as {
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>;
};
const snapshot = (n: string) =>
  JSON.parse(read(`drizzle/migrations/meta/${n}_snapshot.json`)) as {
    id: string;
    prevId: string;
  } & Record<string, unknown>;

const COLUMNS = ["media_width", "media_height", "duration_ms", "caption_edited_at"];

describe("drizzle bookkeeping for 0025", () => {
  const entry = JOURNAL.entries.find((e) => e.tag === "0025_posts_media_shape");

  it("follows 0023 in the journal, before 0026 (0022 and 0024: not written)", () => {
    const e23 = JOURNAL.entries.find((e) => e.tag === "0023_brand_ad_copies")!;
    const e26 = JOURNAL.entries.find((e) => e.tag === "0026_booked_rights_release")!;
    expect(entry).toEqual({
      idx: 23,
      version: "7",
      when: 1792417084287,
      tag: "0025_posts_media_shape",
      breakpoints: true,
    });
    expect(entry!.when).toBeGreaterThan(e23.when);
    // 0026 (main, applied in production first) comes after it in `when` and in idx.
    expect([e26.idx, e26.when > entry!.when]).toEqual([24, true]);
    expect(JOURNAL.entries.map((e) => e.idx)).toEqual(JOURNAL.entries.map((_, i) => i));
    expect(JOURNAL.entries.filter((e) => /^002[24]_/.test(e.tag))).toEqual([]);
  });

  it("has a snapshot chained to 0023's, otherwise the same, and 0026's chained to it", () => {
    const s23 = snapshot("0023");
    const s25 = snapshot("0025");
    expect(s25.prevId).toBe(s23.id);
    // One chain, in journal order: no two snapshots share a parent (drizzle-kit refuses that).
    expect(snapshot("0026").prevId).toBe(s25.id);
    expect(s25.id).not.toBe(s23.id);
    expect({ ...s25, id: "", prevId: "" }).toEqual({ ...s23, id: "", prevId: "" });
  });

  it("says a carousel's stored size is slide 1's: other slides keep their own shapes", () => {
    // manager.ts records the size of photo 1 only, and each slide nobody cropped is baked whole
    // at its own shape (main's #40/#41), so the size describes the cover, not every slide.
    const flat = HEADER.replace(/\n--\s*/g, " ");
    expect(flat).toContain("a carousel's slide 1 (its cover");
    expect(flat).toContain("other slides may each have another");
    expect(flat).not.toContain("every slide has its shape");
  });

  it("verify-0025 builds production's order: 0021, 0023, then 0026, before 0025", () => {
    const run = read("scripts/verify-0025/run.sh");
    const at = (s: string) => run.indexOf(s);
    expect(at('-f "$REPO/drizzle/migrations/0023_brand_ad_copies.sql"')).toBeGreaterThan(
      at('-f "$REPO/drizzle/migrations/0021_booked_posts.sql"'),
    );
    expect(at('-f "$REPO/drizzle/migrations/0026_booked_rights_release.sql"')).toBeGreaterThan(
      at('-f "$REPO/drizzle/migrations/0023_brand_ad_copies.sql"'),
    );
    expect(at('-1 -f "$SQL_FILE"')).toBeGreaterThan(
      at('-f "$REPO/drizzle/migrations/0026_booked_rights_release.sql"'),
    );
    expect(read("scripts/verify-0025/sql/10_pre.sql")).toContain("P1 0026 is applied");
    expect(HEADER.replace(/\n--\s*/g, " ")).toContain(
      "then 0021, 0023 and 0026 in production's order",
    );
  });

  it("names its created_at and how to compute the hash, never a fixed hash", () => {
    expect(HEADER).toContain(`created_at = ${entry!.when}`);
    expect(HEADER).toContain("sha256sum drizzle/migrations/0025_posts_media_shape.sql");
    expect(HEADER).not.toMatch(/\b[0-9a-f]{64}\b/);
    expect(HEADER).toContain("scripts/verify-0025/run.sh");
  });
});

describe("what 0025 does", () => {
  it("adds only the four nullable columns to posts, each IF NOT EXISTS, with no default", () => {
    expect(SQL).toContain("ADD COLUMN IF NOT EXISTS media_width integer,");
    expect(SQL).toContain("ADD COLUMN IF NOT EXISTS media_height integer,");
    expect(SQL).toContain("ADD COLUMN IF NOT EXISTS duration_ms integer,");
    expect(SQL).toContain("ADD COLUMN IF NOT EXISTS caption_edited_at timestamptz;");
    expect(SQL.match(/ADD COLUMN/g)).toHaveLength(4);
    expect(SQL).not.toMatch(/NOT NULL\s*(,|;|DEFAULT)|\bDEFAULT\b/i);
    const tables = [...SQL.matchAll(/ALTER TABLE\s+([\w.]+)/g)].map((m) => m[1]);
    expect(new Set(tables)).toEqual(new Set(["public.posts"]));
  });

  it("changes no grant, policy, trigger or function, and drops nothing", () => {
    expect(SQL).not.toMatch(/\b(GRANT|REVOKE|POLICY|TRIGGER|FUNCTION|DROP)\b/i);
  });

  it("adds both CHECKs NOT VALID inside a duplicate_object guard, then validates them", () => {
    for (const name of ["posts_media_shape_check", "posts_duration_check"]) {
      expect(SQL).toMatch(new RegExp(`ADD CONSTRAINT ${name}[\\s\\S]*?NOT VALID;`));
      expect(SQL).toContain(`ALTER TABLE public.posts VALIDATE CONSTRAINT ${name};`);
    }
    expect(SQL.match(/EXCEPTION WHEN duplicate_object THEN NULL; END \$\$;/g)).toHaveLength(2);
    expect(SQL).toContain("CHECK (duration_ms IS NULL OR duration_ms BETWEEN 0 AND 21600000)");
  });

  it("refuses a half pair: the shape CHECK names both values on its second branch", () => {
    expect(SQL).toMatch(
      /\(media_width IS NULL AND media_height IS NULL\)\s+OR \(media_width IS NOT NULL AND media_height IS NOT NULL\s+AND media_width BETWEEN 1 AND 16384 AND media_height BETWEEN 1 AND 16384\)/,
    );
  });

  it("waits at most 3 s for its lock and reloads PostgREST's schema", () => {
    expect(SQL.trimStart().startsWith("SET LOCAL lock_timeout = '3s';")).toBe(true);
    expect(SQL.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';")).toBe(true);
  });

  it("documents a rollback that drops exactly what it adds", () => {
    const rollback = HEADER.slice(HEADER.indexOf("-- Rollback"));
    for (const c of COLUMNS) expect(rollback).toContain(`DROP COLUMN IF EXISTS ${c}`);
    expect(rollback).toContain("DROP CONSTRAINT IF EXISTS posts_media_shape_check");
    expect(rollback).toContain("DROP CONSTRAINT IF EXISTS posts_duration_check");
  });

  // Lovable regenerates the types from the live database, so the columns appear there only once it
  // does so after 0025 was applied by hand (3 Nov 2026); the app names them only behind
  // MEDIA_SHAPE_ENABLED, its kill switch.
  it("follows the live database in the generated types for posts", () => {
    const types = read("src/integrations/supabase/types.ts");
    const posts = types.slice(
      types.indexOf("      posts: {"),
      types.indexOf("      premium_grants: {"),
    );
    if (!/ {10}media_width\??:/.test(posts)) return;
    for (const c of ["media_width", "media_height", "duration_ms"]) {
      expect(posts).toContain(`          ${c}: number | null\n`);
    }
    expect(posts).toContain("          caption_edited_at: string | null\n");
  });
});
