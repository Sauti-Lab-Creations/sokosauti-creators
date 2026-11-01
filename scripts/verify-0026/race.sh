#!/usr/bin/env bash
# Races on committed rows (run.sh calls it after the second apply). Each race puts the fixture back.
#   R1  two release runs at once: every due post is released once, by one of them (SKIP LOCKED), and
#       each file is queued once.
#   R2  a release while another transaction holds a due post's row (the Collabs reconcile writing it):
#       the post is skipped and counted as backlog, and the next run releases it.
set -euo pipefail
DB="$1"
q() { PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
A=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
P12=00000000-0000-4000-8000-000000000012
POSTS="'00000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000009',
       '00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000012',
       '00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000014'"
T="${TMPDIR:-/tmp}/verify0026.$$"
cleanup() {
  q -c "DELETE FROM public.account_suspensions WHERE user_id = '$A' AND reason = 'race';
        UPDATE public.post_bookings SET files_released_at = NULL WHERE post_id IN ($POSTS);
        DELETE FROM public.storage_cleanup_queue WHERE bucket_id = 'creator-media' AND path LIKE '$A/%';"
  rm -f "$T.a" "$T.b"
}
trap cleanup EXIT

# R1: the suspension makes six posts due (P8, P9, P11 to P14).
q -c "INSERT INTO public.account_suspensions (user_id, reason) VALUES ('$A', 'race')"
q -Atc "BEGIN; SELECT public.release_booked_files_detail(3) ->> 'released'; SELECT pg_sleep(2); COMMIT;" > "$T.a" 2>&1 & sleep 0.5
q -Atc "SELECT public.release_booked_files_detail(50) ->> 'released'" > "$T.b" 2>&1 & wait
a=$(cat "$T.a"); b=$(cat "$T.b")
n=$(q -Atc "SELECT count(*) FROM public.post_bookings WHERE post_id IN ($POSTS) AND files_released_at IS NOT NULL")
dup=$(q -Atc "SELECT count(*) FROM (SELECT path FROM public.storage_cleanup_queue WHERE path LIKE '$A/%' GROUP BY bucket_id, path HAVING count(*) > 1) d")
files=$(q -Atc "SELECT count(*) FROM public.storage_cleanup_queue WHERE bucket_id = 'creator-media' AND path IN (SELECT unnest(files) FROM public.post_bookings WHERE post_id IN ($POSTS))")
want=$(q -Atc "SELECT count(DISTINCT f) FROM public.post_bookings, unnest(files) f WHERE post_id IN ($POSTS)")
if [ "$a" = 3 ] && [ "$b" = 3 ] && [ "$n" = 6 ] && [ "$dup" = 0 ] && [ "$files" = "$want" ]; then
  echo "ok   R1 two release runs at once: six posts released once each (3 + 3), every file queued once"
else
  echo "FAILED: R1 first=$a second=$b released=$n duplicates=$dup queued=$files of $want"; exit 1
fi
cleanup

# R2: P12 is due (its window ended); a writer holds its row for 2 s.
q -Atc "BEGIN; UPDATE public.post_bookings SET updated_at = now() WHERE post_id = '$P12'; SELECT pg_sleep(2); COMMIT;" > /dev/null 2>&1 & sleep 0.5
q -Atc "SELECT (j ->> 'released') || ' ' || (j ->> 'backlog') FROM public.release_booked_files_detail(50) j" > "$T.b" 2>&1
wait
first=$(cat "$T.b")
skipped=$(q -Atc "SELECT files_released_at IS NULL FROM public.post_bookings WHERE post_id = '$P12'")
second=$(q -Atc "SELECT public.release_booked_files_detail(50) ->> 'rights_ended'")
released=$(q -Atc "SELECT files_released_at IS NOT NULL FROM public.post_bookings WHERE post_id = '$P12'")
if [ "$first" = "1 1" ] && [ "$skipped" = t ] && [ "$second" = 1 ] && [ "$released" = t ]; then
  echo "ok   R2 a due post whose row is held is skipped and counted as backlog, then released by the next run"
else
  echo "FAILED: R2 first(released backlog)=$first skipped=$skipped second=$second released=$released"; exit 1
fi
