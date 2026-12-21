#!/bin/sh
set -eu
cd "$(dirname "$0")/../src-tauri/icons"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/AgentMatrix.icon/Assets" "$work/out"
cp icon-source.png "$work/AgentMatrix.icon/Assets/Glass.png"
cp source/macos-icon.json "$work/AgentMatrix.icon/icon.json"
xcrun actool "$work/AgentMatrix.icon" --compile "$work/out" --platform macosx --target-device mac \
  --minimum-deployment-target 11.0 --app-icon AgentMatrix --output-partial-info-plist "$work/icon.plist"
cp "$work/out/AgentMatrix.icns" "$work/out/Assets.car" .
