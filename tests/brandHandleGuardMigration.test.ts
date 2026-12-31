import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Pins supabase/migrations/20261231000000_brand_handle_guard_reads_request_claims.sql against the
// baseline. The behaviour is proven on a real PostgreSQL by part D of scripts/verify-baseline/run.sh.
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const BASELINE_NAME = "20261107000000_baseline_from_lovable.sql";
const NAME = "20261231000000_brand_handle_guard_reads_request_claims.sql";
const BASELINE = read(`supabase/migrations/${BASELINE_NAME}`);
const MIGRATION = read(`supabase/migrations/${NAME}`);

// One whole function statement: from CREATE to the closing dollar quote.
function statement(sql: string, name: string, create: string) {
  const start = sql.indexOf(`${create} public.${name}(`);
  if (start < 0) return "";
  const open = /AS (\$[a-z_]*\$)\n/.exec(sql.slice(start));
  if (!open) return "";
  const bodyStart = start + open.index + open[0].length;
  const end = sql.indexOf(`${open[1]};\n`, bodyStart);
  return sql.slice(start, end + open[1].length + 2);
}
const code = (sql: string) =>
  sql
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("--"))
    .join("\n");

const OLD_LINE =
  "  IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role'";
const NEW_LINES = [
  "  IF (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',",
  "               nullif(current_setting('request.jwt.claim.role', true), '')) = 'service_role'",
  "      AND coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),",
  "                   nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role') = 'service_role') IS NOT TRUE",
].join("\n");

describe(NAME, () => {
  it("is the baseline's function with only the line that reads the role changed", () => {
    const before = statement(BASELINE, "protect_brand_profile_handle", "CREATE FUNCTION");
    const after = statement(
      MIGRATION,
      "protect_brand_profile_handle",
      "CREATE OR REPLACE FUNCTION",
    );
    expect(before.split(OLD_LINE)).toHaveLength(2);
    expect(after).toBe(
      before.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION").replace(OLD_LINE, NEW_LINES),
    );
    expect(after).toContain("LANGUAGE plpgsql SECURITY DEFINER\n    SET search_path TO 'public'");
  });

  it("replaces one function, states the baseline's grants again and does nothing else", () => {
    const fn = statement(MIGRATION, "protect_brand_profile_handle", "CREATE OR REPLACE FUNCTION");
    const outside = code(MIGRATION).replace(fn, "");
    const grants =
      "REVOKE ALL ON FUNCTION public.protect_brand_profile_handle() FROM PUBLIC;\n" +
      "GRANT ALL ON FUNCTION public.protect_brand_profile_handle() TO service_role;\n";
    expect(BASELINE).toContain(grants);
    expect(outside).toContain(grants);
    expect(code(MIGRATION).match(/CREATE /g)).toHaveLength(1);
    expect(outside).toContain("to_regprocedure('public.protect_brand_profile_handle()') IS NULL");
    expect(outside.replace(grants, "")).not.toMatch(
      /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|GRANT|REVOKE|COMMIT|NOTIFY)\b/,
    );
    expect(outside).not.toMatch(/^\s*BEGIN;/m);
    expect(outside).not.toMatch(/__drizzle_migrations|schema_migrations/);
  });

  it("covers every function of the baseline that needs it", () => {
    // Readers of the older per-claim setting in the baseline: three functions, each reads the role only.
    const readers = [...BASELINE.matchAll(/^CREATE FUNCTION public\.([a-z_0-9]+)\(/gm)]
      .map((m) => m[1])
      .filter((n) => statement(BASELINE, n, "CREATE FUNCTION").includes("request.jwt.claim."));
    expect(readers.sort()).toEqual([
      "protect_brand_profile_handle",
      "protect_profile_sensitive_fields",
      "protect_profile_sensitive_insert",
    ]);
    expect(BASELINE.match(/request\.jwt\.claim\.[a-z_]+/g)).toEqual(
      Array(3).fill("request.jwt.claim.role"),
    );
    // The two left alone run with the caller's rights and let the database role service_role through.
    for (const n of ["protect_profile_sensitive_fields", "protect_profile_sensitive_insert"]) {
      const text = statement(BASELINE, n, "CREATE FUNCTION");
      expect(text).not.toContain("SECURITY DEFINER");
      expect(text).toContain("current_user IN ('postgres', 'supabase_admin', 'service_role')");
    }
    // No later migration reads a request setting.
    expect(
      read("supabase/migrations/20261230000000_creator_yearly_launch_promo.sql"),
    ).not.toContain("request.jwt");
  });

  it("sorts after every other file, so 'supabase db push' applies it last", () => {
    const after = readdirSync(join(root, "supabase/migrations"))
      .filter((f) => f > BASELINE_NAME)
      .sort();
    expect(after).toEqual(["20261230000000_creator_yearly_launch_promo.sql", NAME]);
    expect(read("docs/migration/scripts/apply-baseline.sh")).toContain("BASEVER=20261107000000");
  });

  it("is proven by the baseline proof", () => {
    expect(read("scripts/verify-baseline/run.sh")).toContain(`supabase/migrations/${NAME}`);
    expect(read("scripts/verify-baseline/sql/40_handle_guard.sql")).toContain("'H02', 'fix'");
  });
});
