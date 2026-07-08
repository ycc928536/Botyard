#!/usr/bin/env bash
# 构建前下载 Tauri externalBin 所需的 Node.js 运行时。
# 该二进制不进 git（106MB 超 GitHub 100MB 限制），改为构建时按需下载。
set -euo pipefail

NODE_VERSION="22.22.0"
TARGET_TRIPLE="aarch64-apple-darwin"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN_DIR="$REPO_ROOT/src-tauri/bin"
OUT="$BIN_DIR/node-$TARGET_TRIPLE"
PKG="node-v${NODE_VERSION}-darwin-arm64.tar.gz"
URL="https://nodejs.org/dist/v${NODE_VERSION}/$PKG"

# 已存在且可执行则跳过
if [ -x "$OUT" ]; then
  echo "fetch-node: $OUT already present, skip"
  exit 0
fi

OS="$(uname -s)"
ARCH="$(uname -m)"
if [ "$OS" != "Darwin" ] || [ "$ARCH" != "arm64" ]; then
  echo "fetch-node: 当前平台 $OS/$ARCH 未自动支持。" >&2
  echo "           请在 $OUT 手动放置 Node.js v${NODE_VERSION} ($TARGET_TRIPLE) 二进制。" >&2
  exit 1
fi

echo "fetch-node: downloading Node.js v${NODE_VERSION} for ${TARGET_TRIPLE} ..."
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fSL "$URL" -o "$TMP/$PKG"
tar -xzf "$TMP/$PKG" -C "$TMP"
mkdir -p "$BIN_DIR"
cp "$TMP/node-v${NODE_VERSION}-darwin-arm64/bin/node" "$OUT"
chmod +x "$OUT"
echo "fetch-node: installed $OUT"
