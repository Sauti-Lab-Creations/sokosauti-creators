#!/usr/bin/env bash
# Races on committed rows (run.sh calls it after the second apply). Each race leaves nothing behind.
#   R1  two posts for the last slot of a format at once: one is made, the other is type_full.
#   R2  the same post sent twice at once (a retry while the first is still running): one post, and the
#       second answer is a duplicate.
set -euo pipefail
DB="$1"
q() { PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
A=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
K=33333333-3333-4333-8333-333333333333
post() { # id
  printf '%s' "{\"id\": \"$1\", \"creator_id\": \"$A\", \"type\": \"Reel\", \"title\": \"race\", \"cover_url\": \"$A/r-$1.jpg\", \"media_url\": \"$A/r-$1.mp4\", \"trailer_url\": \"$A/r-$1.mp4\"}"
}
call() { # id, then holds its transaction for 2 s
  q -Atc "BEGIN; SELECT public.create_booked_post('$(post "$1")', '$K', 'SS-33333333', 'reel', 1) ->> 'duplicate'; SELECT pg_sleep(2); COMMIT;" 2>&1 | head -1
}
cleanup() {
  q -c "DELETE FROM public.post_bookings WHERE booking_id = '$K'; DELETE FROM public.posts WHERE title = 'race';"
}
trap cleanup EXIT

X=00000000-0000-4000-8000-0000000000e1
Y=00000000-0000-4000-8000-0000000000e2
call "$X" > /tmp/verify0021_r1a.$$ & sleep 0.5
call "$Y" > /tmp/verify0021_r1b.$$ & wait
a=$(cat /tmp/verify0021_r1a.$$); b=$(cat /tmp/verify0021_r1b.$$); rm -f /tmp/verify0021_r1[ab].$$
n=$(q -Atc "SELECT count(*) FROM public.post_bookings WHERE booking_id = '$K'")
p=$(q -Atc "SELECT count(*) FROM public.posts WHERE title = 'race'")
if [ "$a" = "false" ] && [[ "$b" == *type_full* ]] && [ "$n" = 1 ] && [ "$p" = 1 ]; then
  echo "ok   R1 the last slot taken twice at once: one post ($a), the other refused (type_full), no second post"
else
  echo "FAILED: R1 first=$a second=$b rows=$n posts=$p"; exit 1
fi
cleanup

call "$X" > /tmp/verify0021_r2a.$$ & sleep 0.5
call "$X" > /tmp/verify0021_r2b.$$ & wait
a=$(cat /tmp/verify0021_r2a.$$); b=$(cat /tmp/verify0021_r2b.$$); rm -f /tmp/verify0021_r2[ab].$$
n=$(q -Atc "SELECT count(*) FROM public.post_bookings WHERE booking_id = '$K'")
p=$(q -Atc "SELECT count(*) FROM public.posts WHERE title = 'race'")
if [ "$a" = "false" ] && [ "$b" = "true" ] && [ "$n" = 1 ] && [ "$p" = 1 ]; then
  echo "ok   R2 the same post sent twice at once: made once, the second answer is a duplicate"
else
  echo "FAILED: R2 first=$a second=$b rows=$n posts=$p"; exit 1
fi
