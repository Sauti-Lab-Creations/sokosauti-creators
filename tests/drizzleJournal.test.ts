// The drizzle journal and its snapshots as one whole. Each migration's own test pins its own entry;
// this pins what holds across all of them, so a tool that rewrites the folder can't break it quietly.
//
// What went wrong on 9 Nov 2026: the yearly promo's migration was started with `drizzle-kit
// generate`, which numbers a new file by its place in the journal (26). The files here are numbered
// by hand, and 0022 and 0024 were never written, so place 26 was not number 0026: that was
// 0026_booked_rights_release, two places earlier. The promo took its number and wrote its own
// snapshot over meta/0026_snapshot.json, which left 0027's snapshot pointing at a parent that no
// longer existed.
//
// Since then: the 0026 snapshot is the rights release's again, and the promo has no snapshot, so the
// chain runs 0025 → 0026 → 0027 and on to whatever comes next. The promo keeps its file name, its
// place and its created_at. `drizzle-kit generate` would do the same again: its next file is numbered
// by place, not by the next free number, and writes over that number's snapshot. These tests fail
// when that happens.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIR = new URL("../drizzle/migrations/", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, DIR), "utf8");
const JOURNAL = JSON.parse(read("meta/_journal.json")) as {
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>;
};
const snapshot = (n: string) =>
  JSON.parse(read(`meta/${n}_snapshot.json`)) as { id: string; prevId: string };
/** "0027" of "0027_security_week1". */
const numberOf = (tag: string) => tag.slice(0, 4);

const PROMO = "0026_creator_yearly_launch_promo";

describe("the drizzle journal", () => {
  it("counts its entries from 0 and keeps them in time order", () => {
    expect(JOURNAL.entries.map((e) => e.idx)).toEqual(JOURNAL.entries.map((_, i) => i));
    // drizzle applies an entry only when its `when` is later than the newest row's created_at, so
    // an entry that is out of order, or that shares a time, would be skipped.
    const whens = JOURNAL.entries.map((e) => e.when);
    expect(whens).toEqual([...new Set(whens)].sort((a, b) => a - b));
  });

  it("has one SQL file for each entry, and no SQL file without an entry", () => {
    const files = readdirSync(DIR)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => f.slice(0, -".sql".length));
    expect(files.sort()).toEqual(JOURNAL.entries.map((e) => e.tag).sort());
  });

  it("gives every migration its own number, but for the yearly promo", () => {
    const byNumber = new Map<string, string[]>();
    for (const { tag } of JOURNAL.entries) {
      expect(tag).toMatch(/^\d{4}_[a-z0-9_]+$/);
      byNumber.set(numberOf(tag), [...(byNumber.get(numberOf(tag)) ?? []), tag]);
    }
    expect([...byNumber.values()].filter((tags) => tags.length > 1)).toEqual([
      ["0026_booked_rights_release", PROMO],
    ]);
  });
});

describe("the snapshots", () => {
  // Every migration but the promo has one, named by its number: 0026's is the rights release's.
  const chained = JOURNAL.entries.filter((e) => e.tag !== PROMO);

  it("are one for each migration but the promo, and nothing else", () => {
    const files = readdirSync(new URL("meta/", DIR)).filter((f) => f !== "_journal.json");
    expect(files.sort()).toEqual(chained.map((e) => `${numberOf(e.tag)}_snapshot.json`).sort());
  });

  it("make one chain in the journal's order: each one's parent is the one before it", () => {
    // drizzle-kit refuses two snapshots with one parent, and a parent that is missing breaks the
    // chain without drizzle-kit saying so.
    let parent = "00000000-0000-0000-0000-000000000000";
    const ids = new Set<string>();
    for (const { tag } of chained) {
      const s = snapshot(numberOf(tag));
      expect([tag, s.prevId]).toEqual([tag, parent]);
      expect(ids.has(s.id)).toBe(false);
      ids.add(s.id);
      parent = s.id;
    }
  });
});

describe("the yearly promo's entry", () => {
  const promo = JOURNAL.entries.find((e) => e.tag === PROMO);

  it("keeps its place and its created_at: right after 0027, on 9 Nov 2026", () => {
    const e27 = JOURNAL.entries.find((e) => e.tag === "0027_security_week1")!;
    expect(promo).toEqual({
      idx: e27.idx + 1,
      version: "7",
      when: 1794187324635,
      tag: PROMO,
      breakpoints: true,
    });
    expect(new Date(promo!.when).toISOString()).toBe("2026-11-09T01:22:04.635Z");
  });

  it("keeps its bytes: drizzle records a file's sha256 when it applies it", () => {
    // The file ends without a line break. An editor or a formatter that adds one changes the hash.
    const sql = readFileSync(new URL(`${PROMO}.sql`, DIR));
    expect(createHash("sha256").update(sql).digest("hex")).toBe(
      "d401da91f06ae4b926a974f8f010f0bf5e7cbba3125fe5c6f2582587c6f9f850",
    );
  });
});
