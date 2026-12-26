#!/usr/bin/env bash
# Builds the freestanding WASM slicer for baseline WebAssembly (MVP),
# which is required for old WebViews (Chrome/WebView 67+).
set -euo pipefail
cd "$(dirname "$0")/.."
CC="${CC:-clang}"
mkdir -p web/js
"$CC" --target=wasm32 -mcpu=mvp -O2 -nostdlib -ffreestanding -fno-builtin \
  -fno-math-errno -Wl,--no-entry -Wl,--export-memory -Wl,--strip-all \
  -Wl,--initial-memory=67108864 -Wl,--max-memory=134217728 \
  -o web/slicer.wasm wasm/slicer.c
node tools/embed-wasm.js
