#!/bin/bash
set -e
cd "$(dirname "$0")"
if [ -f MVP/experimental/fingering-review/serve-review.py ]; then
  exec python3 MVP/experimental/fingering-review/serve-review.py --root "$PWD"
fi
exec python3 serve-review.py
