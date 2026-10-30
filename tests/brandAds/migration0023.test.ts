// Contract checks on migration 0023 (the brands' Ad Manager copies). The SQL itself runs on a local
// PostgreSQL in scripts/verify-0023; these keep its bookkeeping and the lists it shares with the app
// from drifting.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const MIGRATION = read("drizzle/migrations/0023_brand_ad_copies.sql");
const HEADER = MIGRATION.slice(0, MIGRATION.indexOf("\nSET LOCAL lock_timeout"));
const JOURNAL = JSON.parse(read("drizzle/migrations/meta/_journal.json")) as {
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>;
};
const snapshot = (n: string) =>
  JSON.parse(read(`drizzle/migrations/meta/${n}_snapshot.json`)) as { id: string; prevId: string };

describe("drizzle bookkeeping for 0023", () => {
  const entry = JOURNAL.entries.find((e) => e.tag === "0023_brand_ad_copies");

  it("follows 0021 in the journal (0022 is the create flow's, not written yet)", () => {
    const e21 = JOURNAL.entries.find((e) => e.tag === "0021_booked_posts")!;
    expect(entry).toEqual({
      idx: 22,
      version: "7",
      when: 1792417082287,
      tag: "0023_brand_ad_copies",
      breakpoints: true,
    });
    expect(entry!.when).toBeGreaterThan(e21.when);
    expect(JOURNAL.entries.map((e) => e.idx)).toEqual(JOURNAL.entries.map((_, i) => i));
  });

  it("has a snapshot chained to 0021's", () => {
    expect(snapshot("0023").prevId).toBe(snapshot("0021").id);
    expect(snapshot("0023").id).not.toBe(snapshot("0021").id);
  });

  it("names its created_at and how to compute the hash, never a fixed hash", () => {
    expect(HEADER).toContain(`created_at = ${entry!.when}`);
    expect(HEADER).toContain("sha256sum drizzle/migrations/0023_brand_ad_copies.sql");
    expect(HEADER).not.toMatch(/\b[0-9a-f]{64}\b/);
  });
});

describe("what 0023 promises", () => {
  it("keeps a creator's copies through their account deletion (owner decision O2)", () => {
    expect(MIGRATION).toContain(
      "creator_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL",
    );
    expect(MIGRATION).not.toMatch(/brand_ad_copies[\s\S]{0,400}ON DELETE CASCADE/);
  });

  it("gives clients nothing: no policy on the tables, none naming the bucket", () => {
    expect(MIGRATION).toContain(
      "REVOKE ALL ON public.brand_ad_copies FROM PUBLIC, anon, authenticated;",
    );
    expect(MIGRATION).toContain(
      "REVOKE ALL ON public.sync_request_log FROM PUBLIC, anon, authenticated;",
    );
    expect(MIGRATION).not.toMatch(/CREATE POLICY/);
    expect(MIGRATION).toContain("VALUES ('brand-ads', 'brand-ads', false, 524288000)");
  });
});
