#!/bin/bash
# Build cli+server for every target, print raw/gzip/xz sizes (bytes). Usage: ./measure.sh [bytecode]
cd "$(dirname "$0")"
mkdir -p out
MODE=${1:-plain}
FLAGS="--compile --minify"
[ "$MODE" = bytecode ] && FLAGS="$FLAGS --bytecode"
for t in darwin-x64 darwin-arm64 linux-x64 linux-arm64 linux-aarch64-android linux-x64-android windows-x64 windows-arm64; do
  for e in cli server; do
    ext=""; case $t in windows*) ext=".exe";; esac
    o="out/$e-$t-$MODE$ext"
    extra=""; [ $e = server ] && extra="--asset=static"
    if bun build $FLAGS $extra --target=bun-$t --outfile=$o src/$e.ts >out/log.tmp 2>&1; then
      raw=$(stat -f %z $o); gz=$(gzip -9 -c $o | wc -c | tr -d ' '); xzs=$(xz -9e -T0 -c $o | wc -c | tr -d ' ')
      echo "$MODE $e $t raw=$raw gzip=$gz xz=$xzs"
    else
      echo "$MODE $e $t FAIL: $(tail -3 out/log.tmp | tr '\n' ' ')"
    fi
  done
done
rm -f out/log.tmp
