#!/bin/bash
# Prints the desktop budgets (PLAN/desktop-plan.md section 5). Usage: budget.sh <nguirim.app> [dmg]
# Env: QA_DYLIB=<dylib> inserted into the app (needs an app re-signed without hardened runtime); RUNS=5.
# macOS only. Footprint = what Activity Monitor calls Memory. Quits only the process it started.
APP=${1:?usage: budget.sh <path/to/nguirim.app> [installer.dmg]}
DMG=${2:-}
RUNS=${RUNS:-5}
BIN="$APP/Contents/MacOS/nguirim-desktop"
LOG=$(mktemp)
fp() { footprint -p "$1" 2>/dev/null | grep -m1 'Footprint:' | sed -E 's/.*Footprint: ([0-9.]+) (KB|MB|GB).*/\1 \2/' | awk '{v=$1; if($2=="KB")v=v/1024; if($2=="GB")v=v*1024; printf "%.1f",v}'; }
app_pid() { pgrep -f "$BIN" | head -1; }
kids() { ps -axo pid,ppid,command | awk -v p="$1" '$2==p && /WebKit/ {print $1}'; }
launch() { # args: extra app args
  local env=(); [ -n "$QA_DYLIB" ] && env=(--env DYLD_INSERT_LIBRARIES="$QA_DYLIB")
  [ "$1" = "--hidden" ] && env+=(--env QA_NOSHOW=1)
  : > "$LOG"; open -n "$APP" "${env[@]}" --env NGUIRIM_DESKTOP_TIMING=1 --stderr "$LOG" --args "$@"; }
stop() { local p; p=$(app_pid); [ -n "$p" ] && kill "$p"; sleep 2; }
[ -n "$(app_pid)" ] && { echo "nguirim-desktop already running from $APP; quit it first"; exit 1; }
[ -n "$DMG" ] && echo "installer: $(stat -f %z "$DMG") bytes ($(echo "scale=1; $(stat -f %z "$DMG")/1048576" | bc) MiB), target <= 45 MB"
echo "load: $(uptime | sed 's/.*load averages*: //')"
launch --hidden; sleep 10; P=$(app_pid)
[ -z "$P" ] && { echo "app did not start"; exit 1; }
echo "idle tray: app $(fp "$P") MB (target ~40), WebKit helper processes: $(kids "$P" | wc -l | tr -d ' ') (expect 0 children; helpers are XPC, listed below)"
ps -axo pid,comm | awk '/com.apple.WebKit/ {print $1}' > "$LOG.before"
echo "idle network sockets: $(lsof -a -i -p "$P" 2>/dev/null | tail -n +2 | wc -l | tr -d ' ') (target 0)"
sidecars=$(pgrep -f "$APP/Contents/MacOS/nguirim-cli" | wc -l | tr -d ' '); echo "idle sidecars: $sidecars (target 0)"
stop
echo "cold start (window_ready_ms, $RUNS runs; no value = window never became ready):"
ms=()
for i in $(seq 1 "$RUNS"); do launch; sleep 6; v=$(grep -o 'window_ready_ms=[0-9]*' "$LOG" | cut -d= -f2); echo "  run $i: ${v:-none}"; [ -n "$v" ] && ms+=("$v"); [ "$i" = 1 ] && { sleep 3; WP=$(app_pid); tot=$(fp "$WP"); for k in $(ps -axo pid,comm | awk '/com.apple.WebKit/ {print $1}'); do grep -qx "$k" "$LOG.before" || tot=$(echo "$tot + $(fp "$k")" | bc); done; echo "  window open total (app + new WebKit pids): $tot MB (target <= 150)"; }; stop; done
if [ ${#ms[@]} -gt 0 ]; then echo "median window_ready_ms: $(printf '%s\n' "${ms[@]}" | sort -n | awk '{a[NR]=$1} END{print a[int((NR+1)/2)]}') (target <= 1000)"; else echo "median window_ready_ms: n/a"; fi
rm -f "$LOG" "$LOG.before"
