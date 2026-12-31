#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
profile=release
for arg in "$@"; do
  if [[ "$arg" == --debug ]]; then profile=debug; fi
done
pnpm exec tauri build --bundles app "$@"
app="$PWD/src-tauri/target/$profile/bundle/macos/Botyard.app"
codesign --verify --deep --strict "$app"
touch "$app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app"
