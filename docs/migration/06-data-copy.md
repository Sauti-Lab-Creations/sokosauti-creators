# Copying the data and the stored files (runbook P3, and again at the cutover)

This page is for the owner and for whoever helps on the day. It covers one piece of the move: bringing the rows and the stored files of both apps from Lovable's export into the two new Supabase projects.

The copy runs on GitHub, as a job that is started by hand from a form. Nothing has to be installed. A phone browser is enough.

It covers the runbook steps P3.1 to P3.9, and their repeat at the cutover (P4.2).

## In short

1. Export the data of the app from Lovable. One file per app.
2. Upload that file into a private bucket named `migration-import` on the new project of the same app.
3. Add four secrets to the SokoSauti repository on GitHub. This is done once.
4. Start the job "Migrate data" four times per app, in this order: `dry-run`, `load`, `storage`, `reconcile`.
5. Read the last line of each run. A run that reached its end closes with a line that starts with `JOB RESULT:`. A run that was stopped closes with a line that starts with `ERROR:` and gives the reason.

A dry run changes nothing. A load either goes through as a whole or changes nothing.

## What is copied and what is not

Copied:

- every table of the app (schema `public`), with all its rows, except `public.backup_config`;
- the list of applied migrations (`drizzle.__drizzle_migrations`);
- the users and their ways to sign in (`auth.users`, `auth.identities`), with the same ids and the same password hashes. Passwords keep working;
- the buckets and every stored file, with the same name, type, owner and dates;
- the positions of the number sequences.

Not copied, on purpose:

- sessions and refresh tokens. Everybody signs in once more after the move;
- the other sign-in bookkeeping (one-time codes, audit log, second-factor and OAuth state);
- scheduled jobs, vault secrets, the queue of outgoing web requests and the realtime bookkeeping. They hold addresses and keys of the old platform. The runbook builds them fresh (P4);
- the migration history of the old platform. The new projects have their own;
- the bucket in which the old platform keeps the export itself (`database_export_...`);
- the rows of `public.backup_config` (SokoSauti). It holds the password of the old nightly backup in plain text, and nothing on the new database can use it. The table stays, empty. The comparison reports a difference if it ever holds a row. The password is still inside the export file, so it should be changed (04-open-questions.md, question 46).

## Before the first run

Do steps 1 to 4 once per app. Steps 5 and 6 are done once.

### 1. Get the export from Lovable

In Lovable, open the project and go to its Cloud pages. Use "Export project data". The result is one file. Its name ends in `.backup` or `.dump`. Do not open it and do not change it.

Both old databases are paused (checked on 30 Dec 2026). A paused database cannot be exported: resume it first, in the same Cloud pages.

Lovable allows one export per project in 24 hours. In November the SokoSauti export was about 77 MB and the Creators export about 4 MB.

### 2. Make the bucket and upload the export

Open the new Supabase project of the app. SokoSauti is project `szfgcqhgkvxlcpmdohhj`. Creators is project `jvtnztadnrvqcjwezyub`.

1. Go to Storage and make a new bucket. Its name is `migration-import`, written exactly like that. Leave "Public bucket" switched off.
2. Open the bucket and upload the export. The simplest is to name the file `export.dump` before the upload. Any other name works too: it is typed into the form later.

This bucket holds personal data of every user. Keep it private. Delete it when the move is over.

The job never copies this bucket, and the comparison leaves it out.

### 3. SokoSauti only: the private files, as zip

Three SokoSauti buckets are private: `email-assets`, `soko-ai-attachments` and `studio-media`. The old platform does not hand out their files without a key, and we do not have that key. So the files travel as zip:

1. In Lovable, open More, then Storage. Download each of the three buckets as a zip.
2. Name each zip after its bucket: `email-assets.zip`, `soko-ai-attachments.zip`, `studio-media.zip`. Do not rename anything inside.
3. Upload the three zips into the bucket `migration-import`, into a folder named `files`. The job looks for `files/email-assets.zip` and so on.

The public buckets need no zip (`brand-public` on SokoSauti, `creator-media` on Creators). The job fetches their files from the public address of the old project, without any key. If the old project is paused or gone by then, give a zip for them too, in the same way. A file that is in a zip is taken from the zip.

The job finds a file in a zip by its name. If the download changed the name, it finds it by size and checksum.

### 4. Check the upload limit of the new project

In the new project, the Storage settings hold an upload size limit. It must be at least as large as the largest thing that goes in:

| App | Largest things | Limit to set |
|---|---|---|
| SokoSauti | the export (about 77 MB), the zip of `email-assets` (about 65 MB) | 100 MB or more |
| Creators | one media file of about 167 MB | 200 MB or more |

On the free plan the limit is 50 MB and cannot be raised, and the whole storage is limited to 1 GB. Both projects therefore need a paid plan for this copy. On 30 Dec 2026 the organization was still on the Free plan. For Creators, set 500 MB if the plan allows it: two of its buckets accept files of that size. The dry run prints the size of the largest file of every bucket.

### 5. Add the four secrets on GitHub

All four go into the SokoSauti repository, also the two for Creators. The job for both apps lives there.

| Name of the secret | What it is | Where to find it |
|---|---|---|
| `SUPABASE_SOKOSAUTI_DB_URL` | the address of the new SokoSauti database, with its password | Supabase, project SokoSauti: Connect, then the line named "Session pooler" |
| `SUPABASE_SOKOSAUTI_SERVICE_KEY` | a secret key of the new SokoSauti project | Supabase, project SokoSauti: Project Settings, API Keys |
| `SUPABASE_CREATORS_DB_URL` | the same address, of the new Creators database | Supabase, project Creators: Connect, "Session pooler" |
| `SUPABASE_CREATORS_SERVICE_KEY` | a secret key of the new Creators project | Supabase, project Creators: Project Settings, API Keys |

On GitHub: open the repository, then Settings, then "Secrets and variables", then Actions, then "New repository secret". Type the name exactly as above, paste the value, save. GitHub never shows the value again.

About the database address:

- Take the session pooler address. Its host ends in `pooler.supabase.com` and its port is `5432`. The address with port `6543` is another pooler and is the wrong one.
- It has a place marked `[YOUR-PASSWORD]`. Put the database password there, without the brackets.
- If the password holds signs such as `@`, `/`, `:` or `#`, each must be written in its percent form (for example `%40` for `@`). Letters and digits need nothing.

About the key:

- Use a key that starts with `sb_secret_`, or the older `service_role` key.
- The publishable key and the `anon` key do not work. The job refuses them before it sends anything.

Never paste any of these values into a chat, an issue or a file. The job never prints them.

### 6. The job must be on the main branch

GitHub shows the start button only for a workflow file that is on the default branch of the repository. The branch with this work has to be merged before the first run.

Lovable follows the main branch too. After the merge the code no longer runs on Lovable, so nobody may press Publish in Lovable again (04-open-questions.md, question 49).

## Running the job

On GitHub: open the repository, then Actions, then "Migrate data" in the list on the left, then "Run workflow". If the GitHub app on the phone does not show the button, use the browser.

The form:

| Field | What to enter |
|---|---|
| App | `sokosauti` or `creators` |
| What to do | `dry-run`, `load`, `storage` or `reconcile` |
| Name of the export file inside the bucket migration-import | `export.dump`, or the name you gave the file. Upper and lower case count. Leave the bucket name out |
| Only with load: first remove the rows that are already in the new database | leave it off, unless a load told you to tick it (see below) |
| Only with load: type the name of the app again | for a load: `sokosauti` or `creators`, the same as in the first field |

Two runs for the same app do not overlap. The second waits for the first.

Run the four modes in this order, for one app and then the other.

### 1. `dry-run`

It changes nothing. It reads the export, lists every table with its number of rows, and checks that the new database has the same tables and columns and that the copy is allowed to write where it must. Then it lists the buckets with their number of files and their sizes.

A good run ends with:

`JOB RESULT: the dry run went through. Nothing was changed.`

### 2. `load`

Type the name of the app into the last field. Without it the job stops before it does anything.

The load writes all rows in one piece. If anything goes wrong on the way, the new database is exactly as it was before. While it writes, the automatic actions of the database are switched off for that one piece of work, so no profile is made twice and no notice is sent. At the end it puts the sign-up action of the database back in place, and compares the number of rows of every table with the export.

A good run ends with:

`JOB RESULT: the rows are loaded and equal the export. Next: run the mode storage.`

If the new database already holds users or rows, for example from a test sign-up on the staging site, the load refuses. Nothing is changed, and the last lines say:

`the target already holds users or rows in the tables to copy; run again with --replace to empty them first`

In the form, `--replace` is the box "first remove the rows that are already in the new database". Start the load again with that box ticked. The job then empties the tables it copies and fills them from the export, again in one piece.

**Once the apps are live on the new projects, never run a load again.** With the box ticked it would put the old export in the place of live rows.

### 3. `storage`

It copies the stored files. It has four steps:

1. it looks for the zips in `migration-import/files`;
2. it copies the files, one by one. A file that is already on the new project with the right size is skipped;
3. it puts the original id, owner and dates back on the record of every file;
4. it compares everything with the export, rows and files.

A good run ends with:

`JOB RESULT: the stored files are copied and everything equals the export.`

Creators holds about 2.6 GB of media (2.4 GiB), so this run takes a while. A run stops after two hours at the latest. If a run stops for any reason, start `storage` again. It goes on where it stopped.

### 4. `reconcile`

It compares the new project with the export and changes nothing. It can be run at any time, as often as wanted.

A good run ends with:

`JOB RESULT: no difference between the export and the target.`

## Reading the result

Open the run on GitHub. A green tick means the job reached its end. A red cross means it stopped.

Scroll down on the page of the run. There is a box titled with the mode and the app, for example "load for sokosauti". It holds the last 200 lines the job printed. The last line is the result, or the reason for the stop. The same lines are inside the step "Run the job".

The job prints numbers, names of tables and buckets, and ids. It never prints a row, the name of a stored file or a secret.

The storage step prints one line per bucket, like these from the rehearsal:

```text
---- Step 1 of 4: files given as zip (bucket migration-import, folder files)
  brand-public (public, 3 file(s) in the export): no zip, the files come from the old project
  email-assets (private, 2 file(s) in the export): zip found, 2 file(s) unpacked
  soko-ai-attachments (private, 1 file(s) in the export): zip found, 1 file(s) unpacked
  studio-media (private, 1 file(s) in the export): zip found, 1 file(s) unpacked
```

What the result lines mean:

| Last line | Meaning | What to do |
|---|---|---|
| `JOB RESULT: the dry run went through. Nothing was changed.` | the export can be read and the new database fits it | run `load` |
| `JOB RESULT: the rows are loaded and equal the export. Next: run the mode storage.` | all rows are in | run `storage` |
| `JOB RESULT: the stored files are copied and everything equals the export.` | rows and files are in and equal the export | done for this app. Then the stored links, see below |
| `JOB RESULT: not every stored file was copied. The list is under step 2. ...` | some files are missing. Each is listed with its bucket, its id and the reason | fix the reason, run `storage` again |
| `JOB RESULT: the files were copied, but the comparison found a difference. The list is under step 4.` | the files are in, something else differs | send the list to whoever helps |
| `JOB RESULT: no difference between the export and the target.` | everything equals the export | nothing |
| `JOB RESULT: the comparison found a difference. The list is above.` | something differs. Before `storage` has run this is normal: the files are not there yet | run `storage`, or send the list |

Stops you may see, and what they mean. Each comes after the word `ERROR:`.

| The job says | Reason |
|---|---|
| `the load failed and was rolled back as a whole; the target is as it was before` | the load met a problem. The line above it gives the reason. The new database is unchanged |
| `a load must be confirmed: type the app name ...` | the last field of the form was empty or held another name |
| `replace only goes with the mode load` | the box was ticked for another mode |
| `the database URL is missing ...` or `the service key is missing ...` | the secret named in the line is not set, or its name has a typing mistake |
| `cannot reach the target database; nothing was changed` | the database address in the secret does not work. The line above it says what is wrong: the password, the form of the address, the host name or the user part |
| `the new project refused the service key ...` | the key is wrong, or it is the key of the other project |
| `the target database does not look like the ... project` | the secrets of the two apps are swapped, or the wrong app was chosen |
| `the new project has no bucket named migration-import` | the bucket is missing or has another name |
| `there is no file at that path in the bucket migration-import ...` | the file name in the form is not the name in the bucket |
| `the target does not match the archive; nothing was changed` | the new database lacks a table or a column, or the copy lacks a right. The lines above name them. This needs whoever built the database |
| `NO ZIP at files/<bucket>.zip. Its files cannot be copied without it.` | a private bucket has files and its zip is not there |
| a file is listed with `the file is larger than the upload limit ...` | raise the upload limit (step 4 above) and run `storage` again |
| a file is listed with `the old project answered HTTP ... for it` | the old project did not hand out a public file. Give a zip for that bucket |

## After the job: the stored links

Some rows hold full web addresses that point at the old project. Two SQL files move them to the new project:

- `docs/migration/scripts/rewrite-urls-sokosauti.sql`
- `docs/migration/scripts/rewrite-urls-creators.sql`

The job does not run them. Someone who can run SQL runs each file once, in the SQL editor of the new project, after `storage` and `reconcile` are clean. This is runbook step P3.8.

What they do:

- Each file is one piece of work. At its end it searches every text column of the app's tables for the old project. If anything is left, it stops and changes nothing, and it names the table and the column.
- Each file ends with a small table: what it changed, and how many rows.
- A file can be run a second time. It then changes nothing.

Creators: public links get the new address (profile pictures and covers, story media, post covers, media and trailers). Signed links in posts become plain paths. The app makes a working link from a plain path by itself. If a signed link names a file that is not on the new project, the file stops and names the post. The top of the file explains the one choice there is ("CHOICE").

SokoSauti: two ad posters hold signed links to their picture. SQL cannot sign a link, so the file needs a new value for each of the two posters. They are filled in near the top of the file ("FILL IN"): either a signed link made on the new project for the same picture, or the picture itself as a `data:image/...` value. As it is in the repository the file refuses and changes nothing. A signed link ends one day, and the picture is gone from the poster on that day, so take the longest lifetime offered. One inbox message gets the new address as well.

Do not commit a filled-in copy of the SokoSauti file. Its links open private files.

After a later load with the box ticked, the rows hold the old links again. Run the two files again.

## At the cutover (runbook P4.2)

The cutover repeats the copy with a fresh export, inside the write freeze:

1. Make a new export in Lovable and upload it into `migration-import`. Give it a new name, or put it in the place of the old `export.dump`.
2. SokoSauti: download the three private buckets as zip again and put them in the place of the old zips.
3. Run `dry-run`.
4. Run `load` with the box ticked and the app name typed.
5. Run `storage`. Only files that are not on the new project yet are uploaded.
6. Run `reconcile`.
7. Run the two SQL files for the stored links again.

Things to know:

- The runbook keeps the cutover clear of 02:15 to 02:20 UTC. The nightly backup job of the database runs then.
- A file that was replaced on the old platform by another file of exactly the same size and name is taken as already copied.
- A file that was deleted on the old platform since the first copy stays on the new project. The comparison then shows more files on the new project than in the export. Delete such files by hand in the Storage pages.

## When the move is over

- Delete the bucket `migration-import` on both new projects. It holds the export, and the export holds every user's data and the password of the old nightly backup.
- Delete the export and the zips from your own devices.
- Remove the four secrets from GitHub. If the secret keys were made only for this job, delete them in Supabase too.

## What was rehearsed

The whole copy was run on this machine against local databases, with made-up rows, for both apps:

```text
bash docs/migration/scripts/rehearse-copy.sh both
```

The rehearsal builds a stand-in of the old database from the app's baseline, writes an export of it the way the old platform does (custom format, zstd), builds a stand-in of the new database the way the real ones were built, and runs the real scripts against it. A small program stands in for the storage service of the old and of the new project.

Its last result, from the database work of 30 and 31 Dec 2026, with the PostgreSQL 16 client of the machine the code was written on:

```text
SUMMARY
  sokosauti: PASSED (73 checks)
  creators: PASSED (66 checks)
  refusals: PASSED (7 checks)
REHEARSAL PASSED
```

With the PostgreSQL 18 client, the one the job uses, there is one more check per app (74 and 67): the archive with statistics, which only a version 18 client can write. A version 18 run passed in round one with 71 and 67 checks. That was before three checks for `public.backup_config` were added to SokoSauti. Not checked: a version 18 run after that change.

The load now prints the line `Rows never copied (the table stays empty on the target): public.backup_config`, and the comparison prints `Rows never copied: public.backup_config holds 0 row(s) on the target`.

What these checks cover:

- Only the wanted tables are copied. No session, token, scheduled job, vault secret, row of the export bucket or row of `public.backup_config` reaches the new database. This was checked in a full dump of the target, against lines that were marked in the source.
- After the load every copied table holds the very same rows as the source. This was compared with a checksum over all rows, not only by counting.
- The automatic actions of the database do not fire during the load. The profiles are the copied ones.
- A row of 3 million characters arrives whole.
- A second load without the box refuses and changes nothing. A load with the box brings back the very same rows.
- The sequences stand where the export has them, or higher where a table needs it. The next new row gets a free number.
- The sign-up action is back after the load, and a test sign-up gets its profile.
- Stored files: the bytes on the new project are the bytes of the source, file by file. Type, cache rule and checksum are the ones of the export. Private files are never asked from the old project. No key is ever sent to the old project.
- Trouble on the way (a server error, a file stored short, a damaged download, a missing zip): the run reports each file with its reason, and the next run goes on where the first stopped.
- A wrong key, a publishable key, a missing bucket, a missing file, a load without the typed name, the other app's database: each is refused before anything is changed.
- The job in every mode, started the way the workflow starts it.
- The two SQL files for the stored links: as shipped, with wrong values, with right values, a second time, and against the other app's database. Afterwards a plain dump of the rows was searched for the old project and held none.
- No run printed a key, a file name or anything from a row, and no run left a file with data behind.

## What only the real data can prove

These points could not be tried here. The first `dry-run` and the first `load` on the real projects show them:

- **The rights of the database user on a hosted project.** The copy must switch off the automatic actions for its own piece of work, write users, write buckets, update the records of stored files and create the sign-up action. The stand-in gives the user the rights a hosted project is known to give. The dry run checks them on the real one and lists what is missing.
- **The real export.** It comes from a version 17 server. The rehearsal's export comes from a version 16 server. The copy reads the export through a strict filter: a line of a kind it does not know stops the job before anything is written.
- **The real storage service.** The stand-in follows its documented answers. Its real answers for very large files, for names with unusual signs and for types a bucket does not allow are only seen there. A file that fails is listed with its reason, and nothing is lost.
- **The zip the old platform makes.** How it names folders and files inside is not known here. The job also finds a file by size and checksum, but this was only tried with zips made here.
- **The real numbers.** The comparison is between the export and the new project. That the export itself is complete can only be seen on the old platform. In the export of 6 November there were 216 users (SokoSauti) and 109 users (Creators), and 112 and 236 stored files.
- **The workflow on GitHub.** The file was checked by two tools, but it has never run. Its first run shows whether the PostgreSQL 18 client installs as written.
- **The two SQL files on the real rows.** They refuse anything they have no rule for, and then change nothing.
- **The servers.** The local server is version 16. The new projects run version 17.

## PostgreSQL 16 on this machine, PostgreSQL 18 in the job

The export is written by `pg_dump` 18. That decides which tools can be used.

| Point | PostgreSQL 16 tools (this machine, 16.16) | PostgreSQL 18 client (the job) |
|---|---|---|
| Reading the real export | Not possible. `pg_restore` 16 stops with `unsupported version (1.16) in file header` | Reads it |
| `\restrict` and `\unrestrict` lines around the SQL that `pg_restore` writes | Written since 16.10, so also here | Written. `psql` must be the same version as `pg_restore` or newer. The scripts check this and stop otherwise |
| The line `SET transaction_timeout = 0;` | Not written. A version 16 server does not know the setting | Written. The scripts keep it for a server of version 17 or newer and leave it out for an older one |
| zstd compression of the export | Read and written | Read and written |
| Planner statistics in an export | `pg_dump` 16 cannot write them | `pg_dump` 18 can. The copy leaves them out. Rehearsed with 471 and 217 such entries |

The job installs the version 18 client from the PostgreSQL project's own package source and checks both versions before it starts. If either tool is not version 18, it stops.

To rehearse with a version 18 client, point `CLIENT_BIN` at its folder:

```text
CLIENT_BIN=/path/to/postgresql-18/bin bash docs/migration/scripts/rehearse-copy.sh both
```

## This page and the runbook

The runbook's steps P3.1 to P3.9 were rewritten on 30 Dec 2026 and now follow this page. In short: P3.1 is the mode `dry-run`; P3.2, P3.3, P3.4 and P3.9 are the mode `load`; P3.5 and P3.6 are the mode `storage`; P3.7 is the mode `reconcile`; P3.8 is the two SQL files for the stored links. Where the two ever differ, the job and this page are right.

## The files

| File | What it is |
|---|---|
| `.github/workflows/migrate-data.yml` | the job on GitHub. It only starts by hand |
| `docs/migration/scripts/migrate-job.sh` | one run of the job. The workflow calls only this |
| `docs/migration/scripts/copy-data.sh` | builds the SQL from the export and loads it |
| `docs/migration/scripts/copy-storage.sh` | copies the stored files |
| `docs/migration/scripts/reconcile.sh` | compares the new project with the export |
| `docs/migration/scripts/lib-copy.sh` | the parts the scripts share |
| `docs/migration/scripts/auth-trigger-creators.sql` | the sign-up statement of the Creators baseline, word for word |
| `docs/migration/scripts/rewrite-urls-sokosauti.sql`, `rewrite-urls-creators.sql` | the stored links, run by hand |
| `docs/migration/scripts/rehearse-copy.sh` and the folder `rehearsal` | the rehearsal |

All of these are in the SokoSauti repository, also the parts for Creators. `docs/migration/scripts/apply-baseline.sh` (in both repositories, the same file) builds the stand-in of the new database for the rehearsal.
