#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
rustc --target wasm32-unknown-unknown -C opt-level=z -C panic=abort -C lto=fat \
  -C codegen-units=1 -C strip=symbols --crate-type=cdylib "$ROOT/src/game-core/lib.rs" -o "$ROOT/src/assets/game-core.wasm"
