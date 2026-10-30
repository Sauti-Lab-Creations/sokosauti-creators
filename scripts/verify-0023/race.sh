#!/usr/bin/env bash
# Races on committed rows (run.sh calls it after the second apply). Each race leaves nothing behind.
#   R1  the same asset.save twice at once (SokoSauti's tick and a Save's nudge): one row, both answers
#       "copying".
#   R2  two asset ids for one delivery at once: one copy, the other a conflict.
#   R3  a purge (asset.delete) and the copy's finish cross: the purge wins, and the files the copy
#       wrote are queued for removal.
set -euo pipefail
DB="$1"
q() { PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
A=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
K=11111111-1111-4111-8111-111111111111
D=d7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7
C=c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1
E=e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7
F=e9e9e9e9-e9e9-4e9e-8e9e-e9e9e9e9e9e9
plan() { # asset
  printf '%s' "[{\"role\": \"cover\", \"index\": 0, \"path\": \"$C/$1/cover-0-c0.jpg\", \"source\": \"$A/7-cover.jpg\"}, {\"role\": \"media\", \"index\": 0, \"path\": \"$C/$1/media-0-h1.mp4\", \"source\": \"$A/7.mp4\"}]"
}
start() { # asset, then holds its transaction for 2 s
  q -Atc "BEGIN; SELECT public.start_brand_ad_copy('$1', '$C', '$A', '$K', '$D', '00000000-0000-4000-8000-000000000007', 'video', '$(plan "$1")', ARRAY['$A/7-cover.jpg', '$A/7.mp4']) ->> 'status'; SELECT pg_sleep(2); COMMIT;" 2>&1 | head -1
}
cleanup() {
  q -c "DELETE FROM public.brand_ad_copies WHERE deliverable_id = '$D'; DELETE FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads';"
}
trap cleanup EXIT
T="${TMPDIR:-/tmp}/verify0023.$$"

start "$E" > "$T.a" & sleep 0.5
start "$E" > "$T.b" & wait
a=$(cat "$T.a"); b=$(cat "$T.b")
n=$(q -Atc "SELECT count(*) FROM public.brand_ad_copies WHERE deliverable_id = '$D'")
if [ "$a" = "copying" ] && [ "$b" = "copying" ] && [ "$n" = 1 ]; then
  echo "ok   R1 the same asset.save twice at once: one copy, both answers copying"
else
  echo "FAILED: R1 first=$a second=$b rows=$n"; exit 1
fi
cleanup

start "$E" > "$T.a" & sleep 0.5
start "$F" > "$T.b" & wait
a=$(cat "$T.a"); b=$(cat "$T.b")
n=$(q -Atc "SELECT count(*) FROM public.brand_ad_copies WHERE deliverable_id = '$D'")
if [ "$a" = "copying" ] && [ "$b" = "conflict" ] && [ "$n" = 1 ]; then
  echo "ok   R2 two assets for one delivery at once: one copy, the other a conflict"
else
  echo "FAILED: R2 first=$a second=$b rows=$n"; exit 1
fi
cleanup

q -Atc "SELECT public.start_brand_ad_copy('$E', '$C', '$A', '$K', '$D', NULL, 'video', '$(plan "$E")', ARRAY['$A/7.mp4'])" > /dev/null
q -Atc "BEGIN; SELECT cardinality(public.purge_brand_ad_copy('$E', 'brand_deleted')); DELETE FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads'; SELECT pg_sleep(2); COMMIT;" > "$T.a" 2>&1 & sleep 0.5
q -Atc "SELECT public.finish_brand_ad_copy('$E', '$(plan "$E")')" > "$T.b" 2>&1 & wait
b=$(cat "$T.b")
s=$(q -Atc "SELECT status FROM public.brand_ad_copies WHERE asset_id = '$E'")
n=$(q -Atc "SELECT count(*) FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads' AND path LIKE '$C/$E/%'")
if [ "$b" = "purged" ] && [ "$s" = "purged" ] && [ "$n" = 2 ]; then
  echo "ok   R3 a purge and a finish cross: the purge wins, the files the copy wrote are queued"
else
  echo "FAILED: R3 finish=$b status=$s queued=$n"; exit 1
fi
rm -f "$T.a" "$T.b"
