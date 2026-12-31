#!/usr/bin/env bash
# Builds once, runs the unit tests (some measure speed, so they need the computer to themselves),
# then the browser tests side by side. Logs go to test-results/.
# Vite allows one preview per project: close the app's own preview first.
cd "$(dirname "$0")/.." || exit 1
mkdir -p test-results/logs
npm run build > test-results/logs/build.log 2>&1 || { tail -20 test-results/logs/build.log; exit 1; }
grep 'First load' test-results/logs/build.log
unit=0; npx vitest run > test-results/logs/unit.log 2>&1 || unit=1
node node_modules/vite/bin/vite.js preview --port 5198 --strictPort > test-results/logs/preview.log 2>&1 & built=$!
node node_modules/vite/bin/vite.js --port 5199 --strictPort > /dev/null 2>&1 & dev=$!
trap 'kill $built $dev 2>/dev/null' EXIT
for _ in $(seq 40); do curl -sf localhost:5198 > /dev/null && curl -sf localhost:5199 > /dev/null && break; sleep 0.25; done
curl -sf localhost:5198 > /dev/null || { cat test-results/logs/preview.log; exit 1; }
npx playwright test editor image --workers=2 --output=test-results/a --reporter=line > test-results/logs/editor.log 2>&1 & a=$!
npx playwright test layout worst-case --workers=2 --output=test-results/b --reporter=line > test-results/logs/layout.log 2>&1 & b=$!
status=0
for p in $a $b; do wait "$p" || status=1; done
grep -hE '^\s+[0-9]+ (passed|failed|flaky|did not run)|Tests ' test-results/logs/{unit,editor,layout}.log
exit $((status || unit))
