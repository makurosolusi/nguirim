#!/bin/bash
# SPIKE: do not merge into packages/. S1 driver: launches the built .app, drives it through $SPIKE_CTL.
# usage: run-s1.sh <app> <workdir>   (relay must run on 127.0.0.1:18080)
set -u
APP=$1; W=$2; mkdir -p $W; CTL=$W/ctl.jsonl; ERR=$W/app.err; : > $CTL; : > $ERR
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
export NGUIRIM_SERVER=http://127.0.0.1:18080
ctl() { echo "$1" >> $CTL; }
waitfor() { timeout 40 bash -c "until grep -q '$1' $ERR; do sleep 0.3; done"; }
open -n "$APP" --stderr $ERR --env SPIKE_CTL=$CTL --env NGUIRIM_SERVER=$NGUIRIM_SERVER
waitfor window_ready; grep window_ready $ERR
ctl '{"a":"spawn"}'; waitfor sidecar_ready; grep -E "spawn_ms|sidecar_ready" $ERR
# 1. desktop sends text, CLI receives over LAN
ctl '{"a":"write","m":{"t":"send","text":"halo dari desktop"}}'
waitfor '"t":"code"'; CODE=$(grep '"t":"code"' $ERR | tail -1 | sed -E 's/.*"code":"([^"]+)".*/\1/')
echo "CLI<-desktop text:"; NGUIRIM_TRANSPORT=lan bun $ROOT/packages/cli/src/main.ts $CODE 2>&1 | tail -3
waitfor '"t":"done"'; grep '"t":"done"' $ERR | tail -1
# 2. desktop sends a file, CLI receives; sha256 compare
ctl '{"a":"spawn"}'; sleep 1.5
dd if=/dev/urandom of=$W/src.bin bs=1m count=${SIZE_MB:-256} 2>/dev/null; SRC=$(shasum -a 256 $W/src.bin | cut -d' ' -f1)
ctl "{\"a\":\"write\",\"m\":{\"t\":\"send\",\"paths\":[\"$W/src.bin\"]}}"
sleep 1; CODE=$(grep '"t":"code"' $ERR | tail -1 | sed -E 's/.*"code":"([^"]+)".*/\1/'); mkdir -p $W/out-cli
S=$(date +%s.%N); (cd $W/out-cli && NGUIRIM_TRANSPORT=lan bun $ROOT/packages/cli/src/main.ts $CODE 2>&1 | tail -2); E=$(date +%s.%N)
echo "desktop->CLI: $(echo "$E - $S" | bc)s sha_src=${SRC:0:16} sha_dst=$(shasum -a 256 $W/out-cli/src.bin | cut -c1-16)"
grep '"t":"done"' $ERR | tail -1 | cut -c1-120
# 3. CLI sends file, desktop receives (accept via ctl write)
sleep 1; ctl '{"a":"spawn"}'; sleep 1.5; dd if=$W/src.bin of=$W/src2.bin bs=1m count=64 2>/dev/null; SRC2=$(shasum -a 256 $W/src2.bin | cut -d' ' -f1)
(NGUIRIM_TRANSPORT=lan bun $ROOT/packages/cli/src/main.ts send $W/src2.bin > $W/cli-send.log 2>&1 &)
sleep 3; CODE=$(grep -o 'Code: [a-z-]*' $W/cli-send.log | head -1 | cut -d' ' -f2); mkdir -p $W/out-desk
ctl "{\"a\":\"write\",\"m\":{\"t\":\"receive\",\"code\":\"$CODE\",\"dest\":\"$W/out-desk\"}}"
waitfor '"t":"offer"'; ctl '{"a":"write","m":{"t":"accept"}}'; sleep 6
echo "CLI->desktop: sha_src=${SRC2:0:16} sha_dst=$(shasum -a 256 $W/out-desk/src2.bin | cut -c1-16)"
grep '"t":"done"' $ERR | tail -1 | cut -c1-160; grep -c '"type":"transport"' $ERR; grep -o '"via":"[a-z]*"' $ERR | sort | uniq -c
