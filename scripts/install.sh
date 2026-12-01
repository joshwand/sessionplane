#!/usr/bin/env bash
# Install or update SessionPlane from the latest GitHub Release.
# Requires: gh (authenticated), and `code` on the PATH.
set -euo pipefail

REPO="joshwand/sessionplane"
TMPDIR="$(mktemp -d)"
trap 'rm -rf "$TMPDIR"' EXIT

gh release download --repo "$REPO" --pattern '*.vsix' --dir "$TMPDIR"
VSIX="$(ls "$TMPDIR"/*.vsix | head -1)"

code --install-extension "$VSIX"
echo "Installed $(basename "$VSIX"). Reload VS Code windows to pick it up."
