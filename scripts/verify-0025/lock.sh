#!/usr/bin/env bash
# The locks (run.sh calls it before the first apply). A reader holding posts in an open
# transaction blocks ALTER TABLE's ACCESS EXCLUSIVE lock: 0025 must give up after its 3 s
# lock_timeout with 55P03 and change nothing, so the operator can simply run it again. And the
# header's note: in the one-transaction apply that lock is held until COMMIT, past both VALIDATEs.
#   L1  0025 against a reader that holds posts for 8 s: it fails in about 3 s, nothing added.
#   L2  0025's whole file in one open transaction (rolled back): posts still holds ACCESS EXCLUSIVE
#       after the VALIDATEs, and a reader with a 0.5 s lock_timeout is turned away.
set -euo pipefail
DB="$1"
SQL_FILE="$2"
q() { PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
T="${TMPDIR:-/tmp}/verify0025.$$"
trap 'rm -f "$T.r" "$T.m" "$T.h" "$T.w"' EXIT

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

# L2: the file as the operator applies it, held open after its last statement, then rolled back.
q -c "BEGIN" -f "$SQL_FILE" -c "SELECT pg_sleep(4)" -c "ROLLBACK" > "$T.h" 2>&1 &
holder=$!
sleep 2
held=$(q -Atc "SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE c.oid = 'public.posts'::regclass AND l.mode = 'AccessExclusiveLock' AND l.granted")
validated=$(q -Atc "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(4)%' AND state = 'active' AND pid <> pg_backend_pid()")
set +e
q -Atc "SET lock_timeout = '500ms'; SELECT count(*) FROM public.posts" > "$T.w" 2>&1
rcode=$?
set -e
wait "$holder"
cols=$(q -Atc "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'posts' AND column_name IN ('media_width', 'media_height', 'duration_ms', 'caption_edited_at')")
if [ "$held" -ge 1 ] && [ "$validated" = 1 ] && [ "$rcode" -ne 0 ] && grep -q "lock timeout" "$T.w" && [ "$cols" = 0 ]; then
  echo "ok   L2 in the one-transaction apply posts stays ACCESS EXCLUSIVE past both VALIDATEs: a reader waits until COMMIT (the header says so)"
else
  echo "FAILED: L2 held=$held sleeping=$validated reader_exit=$rcode columns_after_rollback=$cols"; cat "$T.w" "$T.h"; exit 1
fi
