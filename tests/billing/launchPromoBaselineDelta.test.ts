// Contract checks on the two files the new database needs on top of the baseline:
// supabase/migrations/20261230000000_creator_yearly_launch_promo.sql (the launch gift function, which
// the old database got from drizzle 0026 after the baseline was taken) and
// docs/migration/scripts/cron-creators.sql (the four scheduled jobs). The SQL itself runs on a local
// PostgreSQL in scripts/verify-baseline; these keep the files from drifting away from the drizzle
// files they copy.
import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const DELTA = read("supabase/migrations/20261230000000_creator_yearly_launch_promo.sql");
const DRIZZLE = read("drizzle/migrations/0026_creator_yearly_launch_promo.sql");
const CRON = read("docs/migration/scripts/cron-creators.sql");

/** The CREATE FUNCTION statement, from its first word to the closing "$$;". */
function promoFunction(sql: string): string {
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public.redeem_creator_yearly_promo(");
  expect(start).toBeGreaterThan(-1);
  const end = sql.indexOf("\n$$;\n", start);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end + 5);
}
/** A file without its SQL comments. */
const code = (sql: string) =>
  sql
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("--"))
    .join("\n");
/** The command of one job in cron-creators.sql: the text between $cron$ and $cron$. */
function cronCommand(job: string): string {
  const at = CRON.indexOf(`PERFORM cron.schedule(\n    '${job}',`);
  expect(at).toBeGreaterThan(-1);
  const open = CRON.indexOf("$cron$", at);
  return CRON.slice(open + 6, CRON.indexOf("$cron$", open + 6));
}

describe("the launch gift migration for a database built from the baseline", () => {
  it("carries the drizzle file's function, byte for byte", () => {
    expect(promoFunction(DELTA)).toBe(promoFunction(DRIZZLE));
    expect(promoFunction(DELTA).split("\n").length).toBeGreaterThan(40);
  });

  it("lets a signed-in user and the server call it, and nobody else", () => {
    const rest = code(DELTA.slice(DELTA.indexOf("\n$$;\n") + 5));
    expect(rest).toContain(
      "REVOKE ALL ON FUNCTION public.redeem_creator_yearly_promo(text, text) FROM PUBLIC, anon;",
    );
    expect(rest).toContain(
      "GRANT EXECUTE ON FUNCTION public.redeem_creator_yearly_promo(text, text) TO authenticated, service_role;",
    );
    expect(rest.match(/\bGRANT\b/g)).toHaveLength(1);
    expect(rest).not.toMatch(/TO\s+(PUBLIC|anon)\b/);
  });

  it("keeps the drizzle file's comment on the function", () => {
    const comment =
      /COMMENT ON FUNCTION public\.redeem_creator_yearly_promo\(text, text\) IS '[^']+';/;
    expect(DRIZZLE.match(comment)?.[0]).toBeTruthy();
    expect(DELTA.match(comment)?.[0]).toBe(DRIZZLE.match(comment)?.[0]);
  });

  it("writes no rows, opens no transaction and leaves both migration histories alone", () => {
    const outside = code(DELTA).replace(promoFunction(DELTA), "");
    expect(outside).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|BEGIN|COMMIT)\b/i);
    expect(outside).not.toMatch(/__drizzle_migrations|schema_migrations/);
    expect(outside).toContain("NOTIFY pgrst, 'reload schema';");
  });

  it("sorts after the baseline, so 'supabase db push' applies it on the new database", () => {
    expect("20261230000000" > "20261107000000").toBe(true);
    expect(read("docs/migration/scripts/apply-baseline.sh")).toContain("BASEVER=20261107000000");
  });
});

describe("docs/migration/scripts/cron-creators.sql", () => {
  it("schedules the four jobs of the old database with their schedules", () => {
    const jobs = [
      ...CRON.matchAll(/PERFORM cron\.schedule\(\n {4}'([a-z-]+)',\n {4}'([^']+)',/g),
    ].map((m) => `${m[1]} ${m[2]}`);
    expect(jobs).toEqual([
      "booking-invite-emails */5 * * * *",
      "settle-premium-periods */15 * * * *",
      "storage-cleanup */10 * * * *",
      "purge-sign-in-attempts 23 3 * * *",
    ]);
  });

  it("copies three commands from the drizzle files, byte for byte", () => {
    expect(read("drizzle/migrations/0010_premium_lifecycle.sql")).toContain(
      `$cron$${cronCommand("settle-premium-periods")}$cron$`,
    );
    expect(read("drizzle/migrations/0016_creator_account_deletion.sql")).toContain(
      `$cron$${cronCommand("storage-cleanup")}$cron$`,
    );
    expect(read("drizzle/migrations/0027_security_week1.sql")).toContain(
      `$cron$${cronCommand("purge-sign-in-attempts")}$cron$`,
    );
  });

  it("reads the booking token from the vault when the job runs, and waits 60 seconds", () => {
    const cmd = cronCommand("booking-invite-emails");
    expect(cmd).toContain(
      "url := 'https://creators.sokosauti.com/api/public/cron/booking-invites'",
    );
    expect(cmd).toContain("'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets");
    expect(cmd).toContain("WHERE name = 'booking_cron_secret' LIMIT 1");
    expect(cmd).toContain("timeout_milliseconds := 60000");
  });

  it("holds no token: nothing in the file looks like one", () => {
    expect(CRON).not.toMatch(/\b[0-9a-f]{32,}\b/i);
    expect(CRON).not.toMatch(/Bearer [A-Za-z0-9._~+/=-]{8,}'/);
  });

  it("stops before it changes anything when a part is missing", () => {
    const firstChange = Math.min(
      CRON.indexOf("PERFORM vault.create_secret("),
      CRON.indexOf("PERFORM cron.unschedule("),
    );
    for (const check of [
      "pg_cron is not enabled",
      "pg_net is not enabled",
      "Supabase Vault is not enabled",
      "the app schema is not here",
      "the vault secret booking_cron_secret is missing or empty",
    ]) {
      const at = CRON.indexOf(check);
      expect(at, check).toBeGreaterThan(-1);
      expect(at, check).toBeLessThan(firstChange);
    }
    // One DO block, so a later failure undoes what the block did.
    expect(code(CRON).match(/^DO \$do\$/gm)).toHaveLength(1);
  });

  it("is checked by scripts/verify-baseline/run.sh (executable)", () => {
    const { mode } = statSync(new URL("../../scripts/verify-baseline/run.sh", import.meta.url));
    expect(mode & 0o111).not.toBe(0);
    const run = read("scripts/verify-baseline/run.sh");
    expect(run).toContain("20261230000000_creator_yearly_launch_promo.sql");
    expect(run).toContain("docs/migration/scripts/cron-creators.sql");
  });
});
