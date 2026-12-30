// Security week 1 (audit of 3 Nov 2026: C-1, C-2, C-8, CR-S3, CR-S1). The SQL runs on a local
// PostgreSQL in scripts/verify-0027; these keep migration 0027's bookkeeping and promises, and the app
// code that relies on them, from drifting.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const MIGRATION = read("drizzle/migrations/0027_security_week1.sql");
const HEADER = MIGRATION.slice(0, MIGRATION.indexOf("\nSET LOCAL lock_timeout"));
const BODY = MIGRATION.slice(HEADER.length);
const JOURNAL = JSON.parse(read("drizzle/migrations/meta/_journal.json")) as {
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>;
};
const snapshot = (n: string) =>
  JSON.parse(read(`drizzle/migrations/meta/${n}_snapshot.json`)) as { id: string; prevId: string };

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...sources(rel));
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel);
  }
  return out;
}
const SRC = sources("src").filter((f) => f !== "src/integrations/supabase/types.ts");

describe("drizzle bookkeeping for 0027", () => {
  it("follows 0026 in the journal, and its header says the same created_at", () => {
    const e26 = JOURNAL.entries.find((e) => e.tag === "0026_booked_rights_release")!;
    const e27 = JOURNAL.entries.find((e) => e.tag === "0027_security_week1");
    expect(e27).toEqual({
      idx: e26.idx + 1,
      version: "7",
      when: e26.when + 1000,
      tag: "0027_security_week1",
      breakpoints: true,
    });
    expect(HEADER).toContain(`created_at = ${e27!.when}`);
    // 0027 was the journal's last entry when this was written. The yearly promo (9 Nov 2026) came
    // after it and more will. What holds for all of them: a later entry has a later created_at, or
    // drizzle would skip it (tests/drizzleJournal.test.ts pins the whole journal).
    for (const later of JOURNAL.entries.filter((e) => e.idx > e27!.idx)) {
      expect(later.when).toBeGreaterThan(e27!.when);
    }
    expect(snapshot("0027").prevId).toBe(snapshot("0026").id);
  });

  it("is applied after the build is published, and says so", () => {
    expect(HEADER).toMatch(/Deploy order: publish the build first, then apply this file/);
    expect(HEADER).toContain("scripts/verify-0027/down.sql");
  });
});

describe("what 0027 promises", () => {
  it("leaves no browser INSERT or DELETE on the chat tables, by policy or by grant", () => {
    for (const t of ["conversations", "conversation_participants", "messages"]) {
      expect(BODY).toContain(`REVOKE ALL ON TABLE public.${t} FROM PUBLIC, anon, authenticated;`);
      expect(BODY).not.toMatch(
        new RegExp(`GRANT[^;]*(INSERT|DELETE)[^;]*ON TABLE public\\.${t} TO authenticated`),
      );
      expect(BODY).not.toMatch(
        new RegExp(`CREATE POLICY \\w+ ON public\\.${t} FOR (INSERT|DELETE)`),
      );
    }
    for (const p of [
      "conversations_insert_own",
      "participants_insert",
      "participants_delete_own",
      "messages_insert_member",
    ]) {
      expect(BODY).toContain(`DROP POLICY IF EXISTS ${p}`);
    }
    expect(BODY).toContain(
      "GRANT UPDATE (last_read_at) ON TABLE public.conversation_participants TO authenticated;",
    );
    // Attack review ATK-C2: no browser renames a chat (a rename goes through a server function).
    expect(BODY).not.toMatch(/GRANT UPDATE[^;]*ON TABLE public\.conversations TO authenticated/);
    expect(BODY).not.toMatch(/CREATE POLICY \w+ ON public\.conversations FOR UPDATE/);
    expect(BODY).toContain("DROP POLICY IF EXISTS conversations_update_group_member");
  });

  it("answers membership and suspension only about the caller, and keeps chat pairs and claims single (attack review)", () => {
    // ATK-C1: the policies' helpers are RPCs too; they answer only about auth.uid().
    for (const f of [
      "is_conversation_member(_conversation_id uuid, _user_id uuid)",
      "is_suspended(_user_id uuid)",
    ]) {
      const at = BODY.indexOf(`CREATE OR REPLACE FUNCTION public.${f}`);
      expect(at).toBeGreaterThan(0);
      expect(BODY.slice(at, BODY.indexOf("$$;", at))).toMatch(
        /_user_id IS NOT NULL\s+AND _user_id = auth\.uid\(\)/,
      );
    }
    expect(BODY).toMatch(/ALTER PUBLICATION supabase_realtime DROP TABLE public\.%I/);
    // ATK-C3, ATK-C4, ATK-L1: the three guards.
    expect(BODY).toMatch(
      /CREATE TRIGGER conversation_participants_one_direct_per_pair\s+AFTER INSERT ON public\.conversation_participants/,
    );
    expect(BODY).toMatch(
      /CREATE TRIGGER profiles_protect_sensitive_insert\s+BEFORE INSERT ON public\.profiles/,
    );
    expect(BODY).toMatch(
      /CREATE TRIGGER video_normalization_claims_one_per_helper\s+BEFORE INSERT ON public\.video_normalization_claims/,
    );
    for (const f of [
      "one_direct_chat_per_pair",
      "protect_profile_sensitive_insert",
      "one_live_claim_per_helper",
    ]) {
      expect(BODY).toContain(
        `REVOKE ALL ON FUNCTION public.${f}() FROM PUBLIC, anon, authenticated;`,
      );
    }
    // The server answers the winner's chat when 0027 refuses a second pair.
    expect(read("src/lib/chat/openDirect.server.ts")).toMatch(
      /code === "23505"[\s\S]*existingDirect/,
    );
    // down.sql puts every one of them back as production had it.
    const down = read("scripts/verify-0027/down.sql");
    for (const x of [
      "DROP TRIGGER IF EXISTS conversation_participants_one_direct_per_pair",
      "DROP TRIGGER IF EXISTS profiles_protect_sensitive_insert",
      "DROP TRIGGER IF EXISTS video_normalization_claims_one_per_helper",
      "ALTER PUBLICATION supabase_realtime ADD TABLE public.%I",
      "SELECT EXISTS (\n    SELECT 1 FROM public.conversation_participants",
    ]) {
      expect(down).toContain(x);
    }
  });

  it("drops request_verification and closes the staff check", () => {
    expect(BODY).toContain("DROP FUNCTION IF EXISTS public.request_verification(uuid);");
    for (const f of [
      "has_role(uuid, public.app_role)",
      "approved_verified_count()",
      "is_handle_available(text)",
    ]) {
      expect(BODY).toContain(`'public.${f}'`);
    }
    // A policy calls these as the signed-in user: they must keep EXECUTE (not in the revoked list).
    const section = BODY.slice(
      BODY.indexOf("-- 2. Verification"),
      BODY.indexOf("-- 3. The community"),
    );
    const revoked = section.slice(
      section.indexOf("FOREACH f IN ARRAY ARRAY["),
      section.indexOf("] LOOP"),
    );
    expect(revoked).toContain("'public.has_role(uuid, public.app_role)'");
    for (const f of [
      "is_conversation_member",
      "has_follow_link",
      "is_suspended",
      "is_booked_media",
      "settle_my_premium",
    ]) {
      expect(revoked).not.toContain(`'public.${f}(`);
    }
  });

  it("stages normaliser uploads privately, at the claim's own path, upload-once", () => {
    expect(BODY).toMatch(
      /VALUES \('normalize-staging', 'normalize-staging', false, 524288000, ARRAY\['video\/mp4'\]\)/,
    );
    expect(BODY).toMatch(
      /CREATE POLICY normalize_staging_insert_claimed ON storage\.objects FOR INSERT/,
    );
    expect(BODY).not.toMatch(/ON storage\.objects FOR (UPDATE|DELETE)[^;]*normalize-staging/);
    expect(BODY).not.toMatch(/normalize-staging[^;]*TO anon/);
  });

  it("keeps the normaliser's holds for the service role only (review R1)", () => {
    expect(BODY).toContain(
      "ALTER TABLE public.video_normalization_holds ENABLE ROW LEVEL SECURITY;",
    );
    expect(BODY).toContain(
      "REVOKE ALL ON TABLE public.video_normalization_holds FROM PUBLIC, anon, authenticated;",
    );
    expect(BODY).toMatch(
      /post_id uuid PRIMARY KEY REFERENCES public\.posts\(id\) ON DELETE CASCADE,\n {2}reason text NOT NULL CHECK \(reason IN \('refused', 'unreadable', 'ineligible'\)\)/,
    );
    expect(BODY).not.toMatch(/CREATE POLICY \w+ ON public\.video_normalization_holds/);
    expect(read("scripts/verify-0027/down.sql")).toContain(
      "DROP TABLE IF EXISTS public.video_normalization_holds;",
    );
  });

  it("keeps the sign-in throttle's table for the service role only, with keyed hashes", () => {
    expect(BODY).toContain("ALTER TABLE public.sign_in_attempts ENABLE ROW LEVEL SECURITY;");
    expect(BODY).toContain(
      "REVOKE ALL ON TABLE public.sign_in_attempts FROM PUBLIC, anon, authenticated;",
    );
    expect(BODY).toMatch(
      /subject_hash text NOT NULL CHECK \(subject_hash ~ '\^\[0-9a-f\]\{32\}\$'\)/,
    );
    expect(BODY).toMatch(
      /ip_hash text NOT NULL CHECK \(ip_hash = 'unknown' OR ip_hash ~ '\^\[0-9a-f\]\{32\}\$'\)/,
    );
  });
});

describe("the app code 0027 relies on", () => {
  it("no browser or server code writes a chat, a member or a message with the caller's own client", () => {
    const hits: string[] = [];
    for (const f of SRC) {
      const text = read(f);
      // `supabase` is the caller's own client in server functions and the browser's client elsewhere.
      const re =
        /\bsupabase\s*\.from\(\s*["'](conversations|conversation_participants|messages)["']\s*\)\s*\.(insert|upsert|delete)\b/g;
      for (const m of text.matchAll(re)) hits.push(`${f}: ${m[1]}.${m[2]}`);
    }
    expect(hits).toEqual([]);
  });

  it("only markConversationRead updates a chat table with the caller's client, and only last_read_at", () => {
    const hits: string[] = [];
    for (const f of SRC) {
      const re =
        /\bsupabase\s*\.from\(\s*["'](conversations|conversation_participants|messages)["']\s*\)\s*\.update\((\{[^}]*\})/g;
      for (const m of read(f).matchAll(re))
        hits.push(`${f}: ${m[1]} ${m[2]!.replace(/\s+/g, " ").trim()}`);
    }
    expect(hits).toEqual([
      "src/lib/chat.functions.ts: conversation_participants { last_read_at: new Date().toISOString() }",
    ]);
  });

  it("nothing calls request_verification, and the closed helpers only with the service role", () => {
    const hits: string[] = [];
    for (const f of SRC) {
      const text = read(f);
      if (/request_verification/.test(text)) hits.push(`${f}: request_verification`);
      const re =
        /\b(\w+)\s*\.rpc\(\s*["'](has_role|approved_verified_count|beta50_slots_remaining|is_handle_available|increment_post_views)["']/g;
      for (const m of text.matchAll(re))
        if (m[1] !== "supabaseAdmin") hits.push(`${f}: ${m[1]}.rpc(${m[2]})`);
    }
    expect(hits).toEqual([]);
  });

  it("the community normaliser takes no path from the browser and uploads to the claim's staging path", () => {
    const fns = read("src/lib/posts.functions.ts");
    const submit = fns.slice(fns.indexOf("export const submitCommunityNormalizedMedia"));
    expect(submit.slice(0, submit.indexOf(".handler("))).not.toMatch(/trailer_url|path/);
    const worker = read("src/components/VideoNormalizerWorker.tsx");
    expect(worker).toContain("{ bucket: post.staging_bucket, path: post.staging_path }");
    expect(worker).toMatch(
      /submitCommunityFn\(\{ data: \{ post_id: post\.id, claim_token: post\.claim_token \} \}\)/,
    );
  });
});
