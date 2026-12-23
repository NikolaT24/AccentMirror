#!/bin/sh
set -eu
for f in dist/*.mjs scripts/*.mjs tests/*.mjs
do
  node --check "$f"
done
ACCENTMIRROR_ENGINE=1 node --test tests/*.test.mjs
node scripts/check-intonation.mjs
node scripts/check-regions.mjs --check
node tests/engine.mjs
python -m unittest discover -s local -p test_server.py
