import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Migration 0029: a creator's own session can't write post metrics, the billing email, or a handle
// past the profile form's rule. Its behaviour (counters kept or zeroed, billing email kept, a bad
// handle and a rename inside 30 days refused, the rename clock out of reach, the service role and
// SECURITY DEFINER counters untouched, a second apply) was run on PostgreSQL before the PR; these
// pin that text.
const sql = readFileSync("drizzle/migrations/0029_creator_metric_and_profile_guards.sql", "utf8");
const norm = (s: string) => s.replace(/\s+/g, " ");
const journal = JSON.parse(readFileSync("drizzle/migrations/meta/_journal.json", "utf8")) as {
  entries: Array<{ idx: number; when: number; tag: string }>;
};

describe("migration 0029", () => {
  it("is journal entry 28, after 0028, and safe to re-run", () => {
    expect(journal.entries.find((e) => e.idx === 28)).toMatchObject({
      when: 1794240400000,
      tag: "0029_creator_metric_and_profile_guards",
    });
    expect(journal.entries.map((e) => e.idx)).toEqual(journal.entries.map((_, i) => i));
    expect(sql).toContain("DROP TRIGGER IF EXISTS guard_post_metrics ON public.posts;");
    expect(sql).toContain("DROP TRIGGER IF EXISTS guard_profile_handle_and_billing ON public.profiles;");
  });

  it("keeps every view and watch counter for the server", () => {
    const body = norm(sql);
    for (const c of ["views", "watch_sessions", "watch_ms", "watch_completions", "watch_skips"]) {
      expect(body).toContain(`NEW.${c} := 0;`);
      expect(body).toContain(`NEW.${c} := OLD.${c};`);
    }
    expect(body).toContain("IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN RETURN NEW;");
  });

  it("keeps the billing email and the handle rule of the profile form", () => {
    const body = norm(sql);
    expect(body).toContain("NEW.billing_email := OLD.billing_email;");
    expect(body).toContain("NEW.handle !~* '^[a-z0-9_]{2,40}$'");
    expect(body).toContain("OLD.handle_updated_at > now() - interval '30 days'");
    expect(body).toContain("NEW.handle_updated_at := OLD.handle_updated_at;");
  });

  it("matches the form's own handle rule", () => {
    const form = readFileSync("src/lib/account.functions.ts", "utf8");
    expect(form).toContain('handle: z.string().min(2).max(40).regex(/^[a-z0-9_]+$/i');
  });
});
