#!/bin/bash
# SPIKE: do not merge into packages/
# Footprint (MB) of app, new WebKit helpers, bridge sidecar; footprint = what Activity Monitor calls Memory
fp() { footprint -p $1 2>/dev/null | grep -m1 'Footprint:' | sed -E 's/.*Footprint: ([0-9.]+) (KB|MB|GB).*/\1 \2/' | awk '{v=$1; if($2=="KB")v=v/1024; if($2=="GB")v=v*1024; printf "%.1f",v}'; }
tot=0
APP=$(pgrep -f 'MacOS/nguirim-desktop-spike' | head -1)
[ -z "$APP" ] && { echo "no app"; exit; }
a=$(fp $APP); echo "app $a MB (rss $(ps -o rss= -p $APP | awk '{printf "%.1f",$1/1024}'))"; tot=$(echo "$tot + $a" | bc)
for pid in $(ps -axo pid,comm | grep -i 'com.apple.WebKit' | awk '{print $1}'); do grep -qx "$pid" $TMPDIR/wk-before.txt && continue; v=$(fp $pid); echo "webkit $pid $(ps -o comm= -p $pid | xargs basename) $v MB"; tot=$(echo "$tot + $v" | bc); done
for pid in $(pgrep -f 'MacOS/nguirim-bridge'); do v=$(fp $pid); echo "sidecar $pid $v MB"; tot=$(echo "$tot + $v" | bc); done
echo "TOTAL $tot MB"
