#!/bin/bash
set -eu
cd -- "$(dirname -- "$0")"
if [[ -f revision.txt ]]; then
  exec python3 preview.py --personal-pm
fi
exec python3 preview.py --personal-pm --checkout "$(git rev-parse --show-toplevel)"
