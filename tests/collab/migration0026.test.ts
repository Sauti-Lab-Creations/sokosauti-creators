// Contract checks on migration 0026 (owner decision D7: the files of an approved booked post the creator
// deleted, which the brand never saved, go once the brand's rights end). The SQL itself runs on a local
// PostgreSQL in scripts/verify-0026; these keep its bookkeeping, its promises and the names it shares
// with the release step's caller (src/lib/booked-posts.server.ts) from drifting.
import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { noRelease, releaseResultOf } from "../../src/lib/booked-posts.server";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const MIGRATION = read("drizzle/migrations/0026_booked_rights_release.sql");
const HEADER = MIGRATION.slice(0, MIGRATION.indexOf("\nSET LOCAL lock_timeout"));
const BODY = MIGRATION.slice(HEADER.length);
const SERVER = read("src/lib/booked-posts.server.ts");
const JOURNAL = JSON.parse(read("drizzle/migrations/meta/_journal.json")) as {
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>;
};
const snapshot = (n: string) =>
  JSON.parse(read(`drizzle/migrations/meta/${n}_snapshot.json`)) as { id: string; prevId: string };

/** The body of one CREATE FUNCTION, up to its closing $$. */
function fn(name: string): string {
  const start = BODY.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const open = BODY.indexOf("$$", start);
  return BODY.slice(start, BODY.indexOf("$$", open + 2) + 2);
}

describe("drizzle bookkeeping for 0026", () => {
  const entry = JOURNAL.entries.find((e) => e.tag === "0026_booked_rights_release");

  it("follows 0023 and v3b's 0025 in the journal (0024 is reserved, not written)", () => {
    const e23 = JOURNAL.entries.find((e) => e.tag === "0023_brand_ad_copies")!;
    const e25 = JOURNAL.entries.find((e) => e.tag === "0025_posts_media_shape")!;
    expect(entry).toEqual({
      idx: 24,
      version: "7",
      when: 1792417085287,
      tag: "0026_booked_rights_release",
      breakpoints: true,
    });
    expect(entry!.when).toBeGreaterThan(e23.when);
    expect(entry!.when).toBeGreaterThan(e25.when);
    expect(JOURNAL.entries.map((e) => e.idx)).toEqual(JOURNAL.entries.map((_, i) => i));
  });

  it("has a snapshot chained to 0025's (0023 → 0025 → 0026, the journal's order)", () => {
    expect(snapshot("0026").prevId).toBe(snapshot("0025").id);
    expect(snapshot("0026").id).not.toBe(snapshot("0025").id);
  });

  it("names its created_at and how to compute the hash, never a fixed hash", () => {
    expect(HEADER).toContain(`created_at = ${entry!.when}`);
    expect(HEADER).toContain("sha256sum drizzle/migrations/0026_booked_rights_release.sql");
    expect(HEADER).not.toMatch(/\b[0-9a-f]{64}\b/);
  });

  it("is checked by scripts/verify-0026 (run.sh and race.sh, executable)", () => {
    for (const f of ["run.sh", "race.sh"]) {
      const { mode } = statSync(new URL(`../../scripts/verify-0026/${f}`, import.meta.url));
      expect(mode & 0o111).not.toBe(0);
    }
    expect(read("scripts/verify-0026/run.sh")).toContain(
      "drizzle/migrations/0026_booked_rights_release.sql",
    );
  });
});

describe("what 0026 promises", () => {
  it("is guarded, short-locking and safe to re-run", () => {
    expect(BODY.startsWith("\nSET LOCAL lock_timeout = '3s';")).toBe(true);
    expect(BODY).toMatch(/RAISE EXCEPTION '0026 needs 0016, 0017, 0021_booked_posts and 0023/);
    expect(BODY).toContain("ADD COLUMN IF NOT EXISTS payout_paid_at timestamptz");
    expect(BODY).toContain("DROP TRIGGER IF EXISTS stamp_escrow_payout_paid_at");
    expect(BODY).not.toMatch(/\bDROP (TABLE|COLUMN|FUNCTION)\b|\bTRUNCATE\b|\bDELETE FROM\b/);
    expect(BODY).not.toMatch(/CREATE POLICY/);
  });

  it("counts 12 months in UTC from the later of the approval and the receipt, as SokoSauti does", () => {
    const end = fn("booked_rights_end");
    expect(end).toContain("IMMUTABLE");
    expect(end).toContain(
      "(GREATEST(p_approved_at, p_paid_at) AT TIME ZONE 'UTC' + interval '12 months') AT TIME ZONE 'UTC'",
    );
    expect(end).toContain("p_approved_at IS NOT NULL AND p_paid_at IS NOT NULL");
  });

  it("releases only after the window (strictly), only with the payout received, approval or withdraw first", () => {
    const why = fn("booked_release_reason");
    expect(why).toMatch(/COALESCE\(b\.reviewed_at, b\.notice_sent_at\)/);
    expect(why).toMatch(/e\.payout_status = 'paid'\)\) < p_now/);
    expect(why).toMatch(
      /IN \('moderation', 'child_safety'\)\s+OR b\.notice_sent_at IS NULL\s+THEN NULL/,
    );
    // The licence's early ends: suspension, a refund the escrow here records, a moderator's removal.
    expect(why).toContain("public.account_suspensions s WHERE s.user_id = b.creator_id");
    expect(why).toContain("e.escrow_status = 'refunded'");
    expect(why).toContain(`r.history @> '[{"action": "removed"}]'::jsonb`);
  });

  it("keeps every hold the clean-up paths keep", () => {
    const held = fn("booked_files_held");
    expect(held).toMatch(/r\.status <> 'dismissed'/);
    expect(held).toMatch(/r\.reason = 'child_safety' AND r\.evidence_paths &&/);
    expect(held).toMatch(/r\.pending_files &&/);
    expect(held).toMatch(/r\.status = 'open'/);
    expect(held).toMatch(/r\.target_type = 'post' AND r\.target_id = p_post/);
    expect(held).toMatch(/r\.target_owner_id = p_creator/);
    // A suspension still at work, found through its own report (a chat report's owner may differ):
    // open, leased (a Suspend can run on a report already actioned), not yet recorded for this
    // member, or last recorded with a note to repeat the steps.
    expect(held).toMatch(
      /account_suspensions s\s+JOIN public\.content_reports r ON r\.id = s\.report_id\s+WHERE s\.user_id = p_creator\s+AND \(r\.status = 'open'\s+OR r\.working_until > now\(\)/,
    );
    expect(held).toContain("h.value ->> 'action' = 'suspended'");
    expect(held).toContain("h.value ->> 'detail' LIKE s.user_id::text || ':%'");
    expect(held).toMatch(
      /ORDER BY h\.n DESC\s+LIMIT 1\) LIKE '%repeat the suspension steps%', true\)/,
    );
    expect(held).toMatch(/c\.status = 'copying'/);
    expect(fn("release_booked_files_detail")).toContain(
      "AND NOT public.booked_files_held(b.post_id, b.creator_id, b.deliverable_id, b.files)",
    );
  });

  it("reads a Suspend's record as the moderator page writes it", () => {
    const REPORTS = read("src/lib/reports.server.ts");
    // The hold finds this member's record by the detail's "<user id>: " prefix...
    expect(REPORTS).toContain('return say("suspended", `${owner}: ${detail}`);');
    // ...and keeps holding while it says to repeat: the account listed only in part among others.
    expect(REPORTS).toContain("files: repeat the suspension steps until this note is gone`");
    // The row is written before the evidence is copied, under the report's lease.
    const suspend = REPORTS.slice(REPORTS.indexOf("async function suspendAccount("));
    expect(suspend.indexOf('from("account_suspensions").upsert(')).toBeGreaterThan(-1);
    expect(suspend.indexOf('from("account_suspensions").upsert(')).toBeLessThan(
      suspend.indexOf("await listAccountFiles(admin, owner)"),
    );
  });

  it("stamps the payout receipt in the database, never from a caller", () => {
    const stamp = fn("stamp_escrow_payout_paid_at");
    expect(stamp).toContain("IF NEW.payout_status IS DISTINCT FROM 'paid' THEN");
    expect(stamp).toContain("NEW.payout_paid_at := COALESCE(OLD.payout_paid_at, now());");
    expect(BODY).toContain(
      "BEFORE INSERT OR UPDATE OF payout_status, payout_paid_at ON public.collab_escrow_state",
    );
  });

  it("gives clients nothing and keeps release_booked_files for an older build", () => {
    expect(BODY).toMatch(
      /REVOKE ALL ON FUNCTION public\.booked_rights_end[\s\S]*?FROM PUBLIC, anon, authenticated;/,
    );
    expect(BODY).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.booked_rights_end[\s\S]*?release_booked_files\(integer\)\s+TO service_role;/,
    );
    expect(fn("release_booked_files")).toContain("RETURNS integer");
  });

  it("answers the counts the release step's caller reads, under the names it reads", () => {
    const keys = [
      "released",
      "settled",
      "licence_ended",
      "rights_ended",
      "held",
      "waiting",
      "backlog",
    ];
    for (const k of keys) expect(fn("release_booked_files_detail")).toContain(`'${k}', v_`);
    expect(SERVER).toContain('admin.rpc("release_booked_files_detail"');
    const all = Object.fromEntries(keys.map((k, i) => [k, i + 1]));
    expect(Object.values(releaseResultOf(all)).sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(Object.keys(releaseResultOf(all))).toEqual(Object.keys(noRelease()));
  });
});
