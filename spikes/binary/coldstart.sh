#!/bin/bash
# Usage: coldstart.sh <binary> [runs]; prints min/median/mean ms of `<binary> -v` (wall clock, 3 warmups discarded)
B=$1; N=${2:-30}
for i in 1 2 3; do $B -v >/dev/null; done
python3 -I - "$B" "$N" <<'PY'
import subprocess, sys, time, statistics
b, n = sys.argv[1], int(sys.argv[2])
t = []
for _ in range(n):
    s = time.perf_counter(); subprocess.run([b, "-v"], stdout=subprocess.DEVNULL); t.append((time.perf_counter() - s) * 1000)
print(f"{b} n={n} min={min(t):.1f} median={statistics.median(t):.1f} mean={statistics.mean(t):.1f} max={max(t):.1f} ms")
PY
