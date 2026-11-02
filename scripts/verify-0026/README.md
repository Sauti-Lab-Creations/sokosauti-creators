# verify-0026

Proves `drizzle/migrations/0026_booked_rights_release.sql` on a local PostgreSQL before it is applied to production by hand. The migration covers:
- owner decision D7: the files of an approved booked post the creator deleted, which the brand never saved, go once the brand's 12-month rights window ends or its licence ends early;
- the receipt time it counts from (`collab_escrow_state.payout_paid_at` and its stamp trigger);
- the holds every release now keeps;
- the release step's counts.

The script applies the exact bytes of the file with `psql -v ON_ERROR_STOP=1 -1`, twice, and runs assertions. Any failed assertion stops the run with a non-zero exit.

```sh
PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0026/run.sh                 # the file in this checkout, database d7_cr26
RESET=1 DB=d7_cr26 PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0026/run.sh   # drop d7_cr26 first and rebuild it
```

It needs a running PostgreSQL 16 or 17 that `PGUSER` reaches as a superuser, and `psql`. It creates the database `DB` (default `d7_cr26`) and the Supabase roles when they are missing. It drops nothing but `DB` itself, and only with `RESET=1`. It prints the sha256 of the file it verified: **run it on the exact file you are about to apply, and record that hash in `drizzle.__drizzle_migrations`.**

## What it builds

The same base as `scripts/verify-0021` and `scripts/verify-0023`, whose helpers and fixtures it reuses:
1. The Supabase platform stand-in.
2. Every file in `supabase/migrations`, then drizzle `0000` to `0019`, in order.
3. Production's columns, asserted. This includes the columns 0026 reads in `collab_escrow_state` and `content_reports`, checked against `src/integrations/supabase/types.ts` (`sql/05_production.sql`).
4. verify-0021's creators A, B and the suspended S.
5. The `0021_booked_posts.sql` of this checkout, verify-0023's booked posts P7 to P9, then the `0023_brand_ad_copies.sql` of this checkout.
6. `sql/06_fixture.sql`:
   - the escrow rows the payout pushes left:
     - K1 and K2 paid, K2 with a later push after the receipt;
     - K3 paid without a receipt email;
     - K4 processing;
     - K7 reversed;
     - a paid row keyed by a campaign code only;
   - A's approved posts P11 to P14, deleted by A, with the withdraw confirmed:
     - P11: inside its window;
     - P12: its approval never reached this app, and its window ended on 1 Oct 2026;
     - P13: no payout yet;
     - P14: payout reversed.

## What it asserts

**Before 0026** (`10_pre.sql`): no detail function, no receipt column. 0023's release frees only the withdrawn P9 and keeps every approved deleted post frozen, P12 too: D7's "kept indefinitely".

**After 0026** (`20_asserts.sql`; every scenario is rolled back):

- **T1 Objects and grants.**
  - The column and its one trigger.
  - The holds, the reason and both release functions are SECURITY DEFINER, owned by postgres, with a fixed search path.
  - `booked_rights_end` is IMMUTABLE.
  - `release_booked_files` keeps its integer signature.
  - Clients can run none of them, and a signed-in creator is refused. The service role runs the release.
- **T2 Backfill.** Each paid row gets the later of `updated_at` and `receipt_sent_at`, never earlier than the paid push (`updated_at` is untouched). That includes a row whose receipt email never went. Processing and reversed rows get none. Paid rows and receipt times match one to one.
- **T3 The stamp**, as the receiver's upsert reaches it:
  - a row stored as paid is stamped now, and a non-paid one gets no stamp, whatever the writer sent;
  - a written stamp is ignored;
  - a repeated paid push keeps the first time;
  - processing -> paid stamps;
  - paid -> reversed clears;
  - reversed -> paid stamps again;
  - it all works as the service role.
- **T4 The window's end.**
  - No end without both times; the later of the two counts.
  - Leap day: 29 Feb 2028 ends on 28 Feb 2029, and 28 Feb 2027 ends on 28 Feb 2028.
  - Month ends stay month ends.
  - It is counted in UTC: New York's and Kiritimati's session clocks would each land a day off, and the window doesn't move.
- **T5 Boundaries** (`booked_release_reason` at a given moment). In each case, one second before the end the post is kept, at the end itself it is kept (SokoSauti expires after it), and one second after it is released:
  - the leap day;
  - 12 months after the approval;
  - a payout long after the approval: still kept 12 months after the approval, released 12 months after the receipt;
  - approved long after the payout;
  - an approval this app never heard (counted from the confirmed withdraw).

  These are kept however old the approval: no payout yet, waiting for an account, reversed, no escrow row, or a row keyed by the campaign code only. A new payment runs from the new receipt.
- **T6 Early ends.** The post is released when:
  - the creator is suspended (with or without a payout: all five of A's approved deleted posts go, a live post doesn't);
  - the escrow here says refunded while the booking stays paid;
  - a moderator removed the post through a report about it (also when a later action overwrote `action_taken`).

  A refund before the release still settles the post as 0021 did. An action that removed nothing, or another post's removal, ends nothing. The account's deletion leaves nothing frozen.
- **T7 Holds.** P12 is due; each of these holds it:
  - an actioned child-safety report naming the file (it stays held, frozen and counted, and P9 still goes; a dismissed report holds nothing);
  - an open report naming the file (not once actioned);
  - an open report about the post;
  - an open report about the creator's account (not another creator's);
  - a suspension still at work. The suspension row is written minutes before the account's evidence is copied, and a Suspend can run on a report that is already actioned. It holds every file of the creator while:
    - its report is open (a chat report's, whose owner isn't the creator);
    - its report's lease is held: Remove, then Suspend, on one report; Report to authorities, then Suspend;
    - the report has not recorded this member's suspension (a Suspend cut off when its lease ran out; a second chat member, whose record is not the first one's);
    - its latest record for this member says "repeat the suspension steps" (an account listed only in part).

    Once the report records the suspension without that note and the lease has ended, the licence-ended files go;
  - `pending_files` (not on a dismissed report);
  - a copy being made, found by post, by delivery or by a source file.

  A failed copy holds nothing once the window is over. A ready or purged copy settles the post as 0023 did. The holds also keep 0021's withdrawn post.
- **T8 Never this step's:**
  - a moderator's or a child-safety removal;
  - a withdraw not yet confirmed. This gate keeps every rule, the old ones too: an approved post whose window ended, a withdrawn post and a post in review paid 31 days ago all stay while `notice_sent_at` is empty, and each is released once it is set again;
  - a post still up;
  - a sent-back post (0021's 30-day rule applies);
  - a post in review on an open booking.
- **T9 The step:**
  - the fixture's counts are exact: P9 settled, P12 rights ended, four waiting;
  - files are queued once, no longer frozen, and a second run releases nothing;
  - `p_limit` with backlog, oldest removal first;
  - `release_booked_files` returns the same count;
  - against the real clock, a window that ended one second ago goes and one that ends in a second stays. This pair is skipped on 29 February, when no window can end.

**Second apply:** no row changed (booked posts, escrow rows with their stamps, queue, reports); one trigger and one column; `20_asserts.sql` passes again.

**Races** (`race.sh`, committed rows, put back):
- **R1:** two release runs at once release six posts once each (3 + 3) and queue every file once.
- **R2:** a due post whose row another transaction holds is skipped and counted as backlog, then released by the next run.
