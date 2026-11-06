#!/bin/bash
# usage: fetch-public.sh <app> <ref> <bucket> <name> <size>
app=$1; ref=$2; bucket=$3; name=$4; size=$5
out="/home/user/exports/storage/$app/$bucket/$name"
mkdir -p "$(dirname "$out")"
if [ -f "$out" ] && [ "$(stat -c %s "$out")" = "$size" ]; then echo "OK(cached) $bucket/$name"; exit 0; fi
enc=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$name")
code=$(curl -sS -L -o "$out" -w '%{http_code}' "https://$ref.supabase.co/storage/v1/object/public/$bucket/$enc")
got=$(stat -c %s "$out" 2>/dev/null || echo -1)
if [ "$code" = "200" ] && [ "$got" = "$size" ]; then echo "OK $bucket/$name"; else echo "FAIL http=$code size=$got/$size $bucket/$name"; fi
