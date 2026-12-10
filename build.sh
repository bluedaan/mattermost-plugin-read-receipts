#!/usr/bin/env bash
# Builds dist/<plugin id>-<version>.tar.gz, ready to upload in System Console > Plugins.
#   webapp: esbuild (npx)    server: Go in the golang:1.25-alpine Docker image (linux amd64 + arm64)
# Needs: bash, Node.js (npm/npx), Docker, Python 3.
set -euo pipefail
cd "$(dirname "$0")"

ID=$(node -p "require('./plugin.json').id")
VER=$(node -p "require('./plugin.json').version")
OUT="build/$ID"
HERE=$(pwd -W 2>/dev/null || pwd)

rm -rf ./build
mkdir -p "$OUT/webapp/dist" "$OUT/server/dist" dist


npx --yes esbuild@0.24.0 src/index.jsx \
    --bundle --format=iife --target=es2019 --minify --charset=utf8 \
    --jsx-factory=React.createElement --jsx-fragment=React.Fragment \
    --outfile="$OUT/webapp/dist/main.js"


MSYS_NO_PATHCONV=1 docker run --rm -v "$HERE/server:/src" -v mm-plugin-gomod:/go/pkg/mod -w /src \
    -e GOFLAGS=-buildvcs=false -e GOTOOLCHAIN=local -e CGO_ENABLED=0 golang:1.25-alpine sh -c '
    GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o dist/plugin-linux-amd64 . &&
    GOOS=linux GOARCH=arm64 go build -trimpath -ldflags "-s -w" -o dist/plugin-linux-arm64 .'

cp server/dist/plugin-linux-amd64 server/dist/plugin-linux-arm64 "$OUT/server/dist/"
cp plugin.json "$OUT/"

# pack with Python so the server binaries keep their executable bit (Windows tar drops it)
python - "$ID" "dist/$ID-$VER.tar.gz" <<'PY'
import os, sys, tarfile
pid, out = sys.argv[1], sys.argv[2]
def fix(ti):
    ti.uid = ti.gid = 0; ti.uname = ti.gname = ''
    ti.mode = 0o755 if (ti.isdir() or '/server/dist/' in ti.name) else 0o644
    return ti
with tarfile.open(out, 'w:gz') as t:
    t.add(os.path.join('build', pid), arcname=pid, filter=fix)
PY
ls -l "dist/$ID-$VER.tar.gz"
