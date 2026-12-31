# verify-baseline

Checks, on a local PostgreSQL, what the new Creators database needs on top of the baseline (`supabase/migrations/20261107000000_baseline_from_lovable.sql`, a copy of the live schema of 6 Nov 2026). It proves three things:

- **A.** `supabase/migrations/20261230000000_creator_yearly_launch_promo.sql` brings a database built from the baseline to the state the old database reached on 9 Nov 2026 with `drizzle/migrations/0026_creator_yearly_launch_promo.sql`. It can be applied again.
- **B.** No other drizzle migration made something that the baseline lacks.
- **C.** `docs/migration/scripts/cron-creators.sql` makes the four scheduled jobs, can be run again, and stops with a clear message when a part is missing.
- **D.** `supabase/migrations/20261231000000_brand_handle_guard_reads_request_claims.sql` lets the service role through the brand handle guard (`public.protect_brand_profile_handle`) when the Data API gives its role only in `request.jwt.claims`, and lets nobody else through.

```sh
PGHOST=/tmp PGPORT=55432 PGUSER=postgres scripts/verify-baseline/run.sh
RESET=1 DB=crvb PGHOST=/tmp PGPORT=55432 PGUSER=postgres scripts/verify-baseline/run.sh   # drop the three databases first
```

It needs a running PostgreSQL 16 that `PGUSER` reaches as a superuser, `psql` and coreutils. It was run on 16.16; 17 was not tried. It creates the databases `${DB}_new`, `${DB}_old` and `${DB}_replay` (`DB` defaults to `crvb`) and the Supabase roles when they are missing. It drops nothing but those three databases, and only with `RESET=1`. It is for a local test server. Never point it at a Supabase project. It prints the sha256 of each file it checked. The catalog listings and diffs are kept in `OUT` (a new temporary folder unless you set it).

## What it builds

1. verify-0021's Supabase stand-in (`scripts/verify-0021/sql/00_platform.sql`: roles, `auth.uid()`, storage and realtime tables, Supabase's default grants) and `sql/00_doubles.sql`: test doubles for pg_cron, pg_net, Supabase Vault and pgmq. They are not the real extensions. They keep the names and signatures, and they record what was asked. The vault double keeps its secrets in clear text.
2. `${DB}_new` and `${DB}_old`: the baseline, applied by `docs/migration/scripts/apply-baseline.sh` itself, the way the new project was built. Then the sign-up trigger is put back with the baseline's own line (runbook P3.3).
3. `${DB}_replay`: the old database, from the repo's files in production's order. The 63 files of `supabase/migrations` up to `20260908171352` (two empty stand-ins for functions of Lovable's email queue go in after `20260626194528_email_infra.sql`: `sql/01_email_queue.sql`), then drizzle `0000` to `0019`, `0021`, `0023`, `0026_booked_rights_release`, `0025`, `0027` and `0026_creator_yearly_launch_promo`. `0020_posts_location` is not applied, on purpose.

Two schemas are compared through `sql/catalog.sql`. It prints one line per fact: schemas, tables, columns, constraints, indexes, triggers, functions (an md5 of the definition), policies, types, sequences, comments, every grant (tables, columns, functions, schemas, types, default privileges), the realtime publication, the storage buckets, the installed extensions, the scheduled jobs, the names of the vault secrets and the row count of every table.

## What it asserts

**A, the launch gift**
- A1: the baseline builds as on the new project (43 tables, 69 functions, 53 policies, no job, no secret).
- A2: `apply-baseline.sh` records only the files up to the baseline in the migration history. The new file stays pending, and the script lists it.
- A3, A4: the baseline has no `public.redeem_creator_yearly_promo`. The new file adds exactly three facts: the function, its grants (`authenticated`, `postgres`, `service_role`) and its comment. No row count changes.
- A5: a second apply in one transaction, and a third one statement by statement, leave the catalog unchanged.
- A6: baseline + new file and baseline + drizzle file give the same catalog, line for line.
- A7: the function text is the same in both files, byte for byte.
- A8 (`sql/20_promo.sql`, rolled back): what the function does. A visitor is refused. The service role gets `signin`. A wrong code, the monthly plan, a brand, a suspended, a disabled and a missing account get their reason and nothing is written. A creator gets one year of Premium, paid by promo, KES 0, no renewal, once. A paid month that is still running is kept. A renewing subscription is asked to cancel first.
- A9 (`sql/21_promo_grants.sql`, rolled back): without the schema's default grants the new file still gives the server its access. The drizzle file alone would not.

**B, every drizzle migration against the baseline.** The catalog is listed after each drizzle file. What a file made, and the baseline lacks, is printed per file:
- B1: `0006`, `0010`, `0016` and `0027` made the four scheduled jobs, and `0016` the vault secret `storage_cleanup_secret`. The baseline leaves jobs and secrets out on purpose. `cron-creators.sql` makes them. `0026_creator_yearly_launch_promo` made the function. No other file made anything the baseline lacks.
- B2: `supabase/migrations` made six functions of the retired email queue that the baseline lacks. The old database dropped them before the export and nothing calls them.
- B3: the baseline has two things no migration file makes: the bucket `creator-media` and drizzle's own bookkeeping table.
- B4: 11 functions have another text in the baseline than in the files. Without comments and empty lines they are the same code (`sql/functions_code.sql`). The default privileges differ only in entries for `postgres` itself.

**C, the scheduled jobs**
- C1: without the vault secret `booking_cron_secret` the script stops with a clear message and changes nothing. The same for a secret with a line break in it, an empty `storage_cleanup_secret`, no pg_cron, no pg_net, no vault and no app schema.
- C2, C3: with the secret it makes the four jobs and the secret `storage_cleanup_secret`. A second run leaves the same jobs, commands and secrets.
- C4: `settle-premium-periods`, `storage-cleanup` and `purge-sign-in-attempts` equal the jobs the drizzle files made, schedule and command, byte for byte. Both forms of `booking-invite-emails` are printed. No job holds a token.
- C5 (`sql/30_cron_run.sql`, rolled back): each command runs. The two HTTP jobs post `{}` to their address with the vault token as bearer. `booking-invite-emails` waits 60 seconds. `storage_cleanup_token_valid` accepts the token of `storage-cleanup`. The purge removes only old rows.
- C6: the script changed nothing in the schema besides the four jobs and the two secrets.

**D, the brand handle guard**
- D1 (`sql/40_handle_guard.sql`, rolled back): ten callers are asked of the baseline's function first. `apply-baseline.sh` left the migration unapplied and listed it. H02 is the fault: the service role through the Data API (only `request.jwt.claims` set) renames a linked brand's handle, as brand sign-in does, and is refused.
- D2: the migration applies in one transaction without a notice. It changes one catalog fact, the text of the function. Owner, `SECURITY DEFINER`, `search_path` and grants stay as in the baseline.
- D3: a second and a third apply leave the catalog unchanged.
- D4: the same ten callers after the migration. Two answers differ. H02 is now allowed. H10 is now refused: a token that says `authenticated` is never taken for the service role, whatever the older setting holds. The signed-in brand, another user, the anonymous role and a session with no settings get the answer they got before. The reserved-username rule still holds for everyone.
- D5: the two functions that still read only the older setting (`protect_profile_sensitive_fields`, `protect_profile_sensitive_insert`) run with the caller's rights and let the database role `service_role` through, so they need no change.
- D6: on a database without the baseline the migration refuses and creates nothing.

## What this cannot prove locally

- The old database itself. It could not be read when this was written. The comparison uses the baseline (the export of 6 Nov 2026) and the repo's files. The head of `cron-creators.sql` has the read-only query to compare the jobs once the old database can be read.
- The real pg_cron, pg_net and Supabase Vault. The doubles follow their documented signatures: a named job is replaced when it is scheduled again, `net.http_post(url, body, params, headers, timeout_milliseconds)`, and `vault.create_secret(secret, name, description)` with the view `vault.decrypted_secrets`.
- PostgreSQL 17. The new project runs 17. On 16, `apply-baseline.sh` drops one `SET` line and the `MAINTAIN` privilege from the baseline.
- A real request through the Data API. Part D sets the role and the request settings by hand, the way PostgREST 12 and later set them. The stand-in for `auth.uid()` fails on an empty `request.jwt.claims`, so empty settings and claims that are not JSON are not asked here.
