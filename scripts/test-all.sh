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
# Three browsers at once. A fourth makes an 8 GB computer slower, not faster.
status=0; npx playwright test --project=modules --project=app --workers=3 --output=test-results/browser --reporter=line > test-results/logs/browser.log 2>&1 || status=1
grep -hE '^\s+[0-9]+ (passed|failed|flaky|did not run)|Tests ' test-results/logs/{unit,browser}.log
exit $((status || unit))
