#!/bin/sh
# Runs the four browser test parts side by side; each has its own backend and data folder.
cd "$(dirname "$0")" && out=${1:-$(mktemp -d)} && code=0
for p in pages tabs flows phone; do node ui.cjs "$out" $p > "$out/$p.txt" 2>&1 & eval "id_$p=$!"; done
for p in pages tabs flows phone; do eval "wait \$id_$p" || code=1; cat "$out/$p.txt"; done
exit $code
