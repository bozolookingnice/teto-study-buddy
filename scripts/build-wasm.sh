#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
rustc --target wasm32-unknown-unknown -O -C panic=abort -C lto=fat \
  --crate-type=cdylib "$ROOT/src/game-core/lib.rs" -o "$ROOT/src/assets/game-core.wasm"
