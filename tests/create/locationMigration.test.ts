// Migration 0020 (posts.location) and the switches around it. The column is applied by hand in
// production, and the app reads it only after LOCATION_ENABLED is turned on, so these pins keep the
// migration, its journal entry, the generated types (when they show it), the schema limit and the flag in step.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import * as flags from "../../src/components/create/flags";
import { CreateSchema, feedPostColumns } from "../../src/lib/posts.functions";
import { MAX_LOCATION_LENGTH } from "../../src/lib/posts.server";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const MIGRATION = read("drizzle/migrations/0020_posts_location.sql");
/** The migration without its comments. */
const SQL = MIGRATION.split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n");

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}
const JOURNAL = JSON.parse(read("drizzle/migrations/meta/_journal.json")) as {
  entries: JournalEntry[];
};
const snapshot = (n: string) =>
  JSON.parse(read(`drizzle/migrations/meta/${n}_snapshot.json`)) as {
    id: string;
    prevId: string;
  } & Record<string, unknown>;

describe("flags (owner decisions, 29 and 30 Oct 2026)", () => {
  it("ships P1 only: no contest, no location until 0020 is applied; v3a frames, 4:5 tiles, the post menu, the edit tools and the quiet normaliser; v3b's Edit caption, the media shape since 0025 was applied (3 Nov 2026), and no Trim and Sound until D6", () => {
    expect({ ...flags }).toEqual({
      CREATE_V2: true,
      CONTEST_ENABLED: false,
      LOCATION_ENABLED: false,
      PLUS_HOLD_TO_UPLOAD: true,
      COMMUNITY_GATE: true,
      FEED_FRAMES: true,
      GRID_45: true,
      // No TALL_PHOTOS: Home's card is 4:5 to 1.91:1 for photos and videos, media whole (owner,
      // 1 Nov 2026, after #39's 9:16 photos in production).
      // The Reels tab's layout: each reel at its shape above a solid dock (owner, 1 Nov 2026).
      REELS_LAYOUT: true,
      POST_MENU: true,
      // Edit caption (v3b, 3.7); its "Edited" mark comes with MEDIA_SHAPE_ENABLED.
      CAPTION_EDIT: true,
      // On since migration 0025 was applied in production (3 Nov 2026, drizzle row 24); it stays
      // the kill switch (off: nothing names the four columns; tests/posts/mediaShape.test.ts).
      MEDIA_SHAPE_ENABLED: true,
      EDIT_TOOLS: true,
      PHOTO_LOOKS: true,
      PHOTO_ROTATE: true,
      // Trim and Sound (v3b, 5.7) are built and tested in Chromium; on after D6 on real phones.
      VIDEO_TRIM: false,
      NORMALIZER_QUIET: true,
    });
  });
});

describe("migration 0020", () => {
  it("adds one nullable text column of 1 to 60 characters, and is safe to re-run", () => {
    expect(SQL).toContain("ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS location text;");
    expect(SQL).toMatch(/CHECK \(location IS NULL OR char_length\(location\) BETWEEN 1 AND 60\)/);
    expect(SQL).toMatch(/IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint/);
    expect(SQL).not.toMatch(/NOT NULL|DEFAULT|POLICY|TRIGGER|GRANT|REVOKE|DROP/i);
  });

  it("touches no other table", () => {
    const tables = [...SQL.matchAll(/ALTER TABLE\s+([\w.]+)/g)].map((m) => m[1]);
    expect(new Set(tables)).toEqual(new Set(["public.posts"]));
  });

  it("matches the schema's limit and the server's", () => {
    expect(MAX_LOCATION_LENGTH).toBe(60);
    const base = { type: "Photo", title: "t", cover_url: "u/1.jpg" };
    expect(() => CreateSchema.parse({ ...base, location: "x".repeat(60) })).not.toThrow();
    expect(() => CreateSchema.parse({ ...base, location: "x".repeat(61) })).toThrow();
  });

  it("has a journal entry after 0019, and a snapshot chained to 0019's", () => {
    const e19 = JOURNAL.entries.find((e) => e.idx === 19)!;
    const e20 = JOURNAL.entries.find((e) => e.idx === 20);
    expect(e20).toEqual({
      idx: 20,
      version: "7",
      when: e20!.when,
      tag: "0020_posts_location",
      breakpoints: true,
    });
    expect(e20!.when).toBeGreaterThan(e19.when);
    expect(JOURNAL.entries.map((e) => e.idx)).toEqual(JOURNAL.entries.map((_, i) => i));
    const s19 = snapshot("0019");
    const s20 = snapshot("0020");
    expect(s20.prevId).toBe(s19.id);
    expect(s20.id).not.toBe(s19.id);
    expect({ ...s20, id: "", prevId: "" }).toEqual({ ...s19, id: "", prevId: "" });
  });

  // Lovable regenerates the types from the live database, so posts.location appears there only
  // once 0020 is applied by hand; until then it is absent, and the app reads it only behind the flag.
  it("follows the live database in the generated types for posts (Row, Insert and Update)", () => {
    const types = read("src/integrations/supabase/types.ts");
    const posts = types.slice(
      types.indexOf("      posts: {"),
      types.indexOf("      premium_grants: {"),
    );
    if (!/ {10}location\??:/.test(posts)) return;
    expect(posts).toContain("          location: string | null\n");
    expect(posts.match(/ {10}location\?: string \| null\n/g)).toHaveLength(2);
  });
});

describe("reads name location only behind the flag", () => {
  // The three feed selects as they were before migrations 0020 and 0025 (and are with
  // MEDIA_SHAPE_ENABLED off), with is_premium on the creator since the badge became Premium's
  // (src/lib/verifiedBadge.ts, 2 Nov 2026).
  const CARD =
    "id,type,title,caption,category,industry,is_hd,views,cover_url,trailer_url,slides,collab_brand,video_normalized,created_at,creator:profiles!posts_creator_id_fkey(id,handle,display_name,avatar_url,verified,is_premium)";
  const LIST =
    "id,type,title,caption,category,industry,is_hd,views,watch_sessions,watch_ms,watch_completions,watch_skips,cover_url,trailer_url,slides,collab_brand,video_normalized,created_at,creator:profiles!posts_creator_id_fkey(id,handle,display_name,avatar_url,verified,is_premium)";
  /** A select as it ships: 0025's columns after collab_brand (MEDIA_SHAPE_ENABLED on). */
  const shaped = (s: string) =>
    s.replace(
      "collab_brand,",
      "collab_brand,media_width,media_height,duration_ms,caption_edited_at,",
    );

  /** posts.functions' feedPostColumns with the given switches. */
  async function columnsWith(over: { LOCATION_ENABLED?: boolean; MEDIA_SHAPE_ENABLED?: boolean }) {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      ...over,
    }));
    return (await import("../../src/lib/posts.functions")).feedPostColumns;
  }

  afterEach(() => {
    vi.doUnmock("@/components/create/flags");
    vi.resetModules();
  });

  it("listPosts, getPostById and searchAll select what they ship with while LOCATION_ENABLED is off: 0025's columns, no location", () => {
    expect(feedPostColumns()).toBe(shaped(CARD));
    expect(feedPostColumns({ watchStats: true })).toBe(shaped(LIST));
    expect(feedPostColumns({ watchStats: true }).split(",")).not.toContain("location");
  });

  it("and what they did before 0025 with MEDIA_SHAPE_ENABLED off (the kill switch)", async () => {
    const columns = await columnsWith({ MEDIA_SHAPE_ENABLED: false });
    expect(columns()).toBe(CARD);
    expect(columns({ watchStats: true })).toBe(LIST);
    expect(columns({ watchStats: true }).split(",")).not.toContain("location");
  });

  it("add location once LOCATION_ENABLED is on", async () => {
    const columns = await columnsWith({ LOCATION_ENABLED: true });
    expect(columns()).toBe(shaped(CARD).replace("collab_brand,", "collab_brand,location,"));
    expect(columns({ watchStats: true })).toBe(
      shaped(LIST).replace("collab_brand,", "collab_brand,location,"),
    );
    // With MEDIA_SHAPE_ENABLED off, location alone, as before 0025.
    const before0025 = await columnsWith({ LOCATION_ENABLED: true, MEDIA_SHAPE_ENABLED: false });
    expect(before0025()).toBe(CARD.replace("collab_brand,", "collab_brand,location,"));
    expect(before0025({ watchStats: true })).toBe(
      LIST.replace("collab_brand,", "collab_brand,location,"),
    );
  });

  it("every posts read that names location goes through feedPostColumns", () => {
    const src = read("src/lib/posts.functions.ts");
    expect(src.match(/\.select<string, FeedPostRow>\(feedPostColumns\(/g)).toHaveLength(3);
    expect(src.match(/"location"/g)).toHaveLength(1);
  });
});
