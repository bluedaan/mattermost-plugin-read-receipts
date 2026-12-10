#!/usr/bin/env bash
# Development helper: build and install into a local Mattermost test container.
#   CONTAINER=mattermost-preview bash deploy-local.sh
set -euo pipefail
cd "$(dirname "$0")"
CONTAINER=${CONTAINER:-mattermost-preview}
bash build.sh >/dev/null
ID=$(node -p "require('./plugin.json').id")
VER=$(node -p "require('./plugin.json').version")
export MSYS_NO_PATHCONV=1
docker cp "dist/$ID-$VER.tar.gz" "$CONTAINER:/tmp/plugin.tar.gz"
docker exec -e USER=mm -e HOME=/tmp "$CONTAINER" sh -c \
  "mmctl --local plugin add /tmp/plugin.tar.gz --force && mmctl --local plugin enable $ID"
