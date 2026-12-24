#!/bin/bash
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$src/build/BB-Live.app}"
mkdir -p "$out/Contents/MacOS" "$out/Contents/Resources/web"
cp "$src/Info.plist" "$out/Contents/"
cp "$src"/{bb,signals,delivery,main}.py "$out/Contents/Resources/"
cp "$src"/web/* "$out/Contents/Resources/web/"
if [[ "${BB_LIVE_DEMO:-0}" == "1" ]]; then
  node "$src/demo/build.cjs" "$out/Contents/Resources/demo/simulation.html"
fi
swiftc -parse-as-library -enable-bare-slash-regex -module-cache-path "$src/build/cache" -target "$(uname -m)-apple-macosx26.0" "$src/Insights.swift" "$src/Viewer.swift" -o "$out/Contents/MacOS/BB-Live"
codesign --force --sign - "$out"
codesign --verify --strict "$out"
