#!/usr/bin/env bash
# Build the extension from this checkout, package a .vsix, and install it into VS Code.
# Requires: pnpm, and a VS Code CLI on the PATH (`code`, or set CODE_BIN).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXTENSION_DIR="$REPO_ROOT/packages/extension"
CODE_BIN="${CODE_BIN:-code}"

if ! command -v "$CODE_BIN" >/dev/null 2>&1; then
  echo "VS Code CLI '$CODE_BIN' not found on PATH. Install it via the 'Shell Command: Install code command in PATH' palette entry, or set CODE_BIN." >&2
  exit 1
fi

pnpm -r build

rm -f "$EXTENSION_DIR"/*.vsix
pnpm --filter sessionplane package

VSIX="$(ls -t "$EXTENSION_DIR"/*.vsix | head -1)"
if [ -z "$VSIX" ]; then
  echo "No .vsix produced in $EXTENSION_DIR" >&2
  exit 1
fi

"$CODE_BIN" --install-extension "$VSIX" --force
echo "Installed $(basename "$VSIX"). Reload VS Code windows to pick it up."
