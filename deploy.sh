#!/usr/bin/env bash
# Deploy the stations app from WSL:
#   bash deploy.sh [user@host:/path/to/webroot/]
#
# Stamps a fresh cache-busting version (?v=<datetime>) into every local
# script/CSS URL in index.html, then rsyncs the folder to the web host.
# The destination can be set below or passed as the first argument.
set -euo pipefail

cd "$(dirname "$0")"

DEST="kapsi:www/fmi-obs/"   # <-- set your real destination here

if [[ "$DEST" == "user@host:"* ]]; then
  echo "error: rsync destination not set — edit DEST in deploy.sh or pass it as the first argument" >&2
  exit 1
fi

V="$(date +%Y%m%d-%H%M%S)"

# Bump the ?v= suffix on every local asset reference in index.html.
sed -i -E "s/\?v=[0-9A-Za-z._-]+/?v=${V}/g" index.html
echo "Stamped version ${V} into index.html"

# Add --delete if you want files removed locally to also disappear remotely.
rsync -avz --exclude 'deploy.sh' ./ "$DEST"

echo "Deployed version ${V} to ${DEST}"
