#!/bin/bash
# SPIKE: do not merge into packages/
# $1 = Accept|Decline
W=$TMPDIR/s1; ROOT=/Users/bip/Documents/makuro-solusi/nguirim-desktop-spike; export NGUIRIM_SERVER=http://127.0.0.1:18080
echo '{"a":"spawn"}' >> $W/ctl.jsonl; sleep 1.5
(NGUIRIM_TRANSPORT=lan bun $ROOT/packages/cli/src/main.ts send -t "hello from cli $1" > $W/cli-send.log 2>&1 &)
sleep 2.5; CODE=$(grep -o 'Code: [a-z-]*' $W/cli-send.log | head -1 | cut -d' ' -f2)
mkdir -p $W/out-n; echo "{\"a\":\"write\",\"m\":{\"t\":\"receive\",\"code\":\"$CODE\",\"dest\":\"$W/out-n\"}}" >> $W/ctl.jsonl
for i in $(seq 1 20); do R=$(timeout 25 osascript $(dirname "$0")/click-notification-action.applescript "$1" 2>&1); case "$R" in clicked*) break;; esac; sleep 0.5; done; echo "ax: $R"
sleep 4; grep -E "notification_action|SPIKE bridge.*(offer|done|error)" $W/app.err | tail -4 | cut -c1-220; tail -3 $W/cli-send.log
