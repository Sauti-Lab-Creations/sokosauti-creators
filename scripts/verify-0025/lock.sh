#!/usr/bin/env bash
# The lock timeout (run.sh calls it before the first apply). A reader holding posts in an open
# transaction blocks ALTER TABLE's ACCESS EXCLUSIVE lock: 0025 must give up after its 3 s
# lock_timeout with 55P03 and change nothing, so the operator can simply run it again.
#   L1  0025 against a reader that holds posts for 8 s: it fails in about 3 s, nothing added.
set -euo pipefail
DB="$1"
SQL_FILE="$2"
q() { PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
T="${TMPDIR:-/tmp}/verify0025.$$"
trap 'rm -f "$T.r" "$T.m"' EXIT

q -Atc "BEGIN; SELECT count(*) FROM public.posts; SELECT pg_sleep(8); COMMIT;" > "$T.r" 2>&1 &
reader=$!
sleep 1
start=$(date +%s.%N)
set +e
q -1 -f "$SQL_FILE" > "$T.m" 2>&1
code=$?
set -e
took=$(echo "$(date +%s.%N) - $start" | bc)
wait "$reader"
cols=$(q -Atc "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'posts' AND column_name IN ('media_width', 'media_height', 'duration_ms', 'caption_edited_at')")
cons=$(q -Atc "SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.posts'::regclass AND conname IN ('posts_media_shape_check', 'posts_duration_check')")
if [ "$code" -ne 0 ] && grep -q "lock timeout" "$T.m" && [ "$cols" = 0 ] && [ "$cons" = 0 ] \
   && [ "$(echo "$took < 6" | bc)" = 1 ]; then
  echo "ok   L1 a reader holding posts: 0025 gives up after the lock timeout ($(printf '%.1f' "$took") s), nothing added"
else
  echo "FAILED: L1 exit=$code took=${took}s columns=$cols constraints=$cons"; cat "$T.m"; exit 1
fi
