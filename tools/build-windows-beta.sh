#!/usr/bin/env bash
# Refresh the prepared Windows portable runtime. An optional second archive is
# used only to exercise the first startup-update release against an older version.
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
win="$repo/dist/Interview-Assistant-win-x64"
app="$win/resources/app"
archive="$repo/dist/Interview-Assistant-Windows-x64.zip"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$app/tools"
rm -rf -- "$app/src"
rm -f -- "$app/assets/demo.gif" "$app/assets/screenshot.png" "$app/assets/workspace-demo.mp4"
node "$repo/tools/copy-runtime.cjs" "$app"
cp "$repo/package.json" "$app/"
cp "$repo/LICENSE" "$win/resources/LICENSE"
cp "$repo/THIRD_PARTY_NOTICES.md" "$win/resources/THIRD_PARTY_NOTICES.md"
cp "$repo/tools/Install-Windows.ps1" "$app/tools/"
(cd "$win" && zip -q -r "$stage/current.zip" .)
unzip -tqq "$stage/current.zip"
cp "$stage/current.zip" "$archive.pending"
mv "$archive.pending" "$archive"
if [[ -n "${1:-}" ]]; then
  baseline=$(realpath -m "$1")
  cd "$stage"
  mkdir -p resources/app/src/shared
  python3 -c 'import json,sys; data=json.load(open(sys.argv[1])); data["version"]="1.4.99"; json.dump(data,sys.stdout)' "$app/package.json" > resources/app/package.json
  python3 -c 'import json,sys; data=json.load(open(sys.argv[1])); data["windowsStartupUpdates"]=True; json.dump(data,sys.stdout)' "$app/src/shared/beta.json" > resources/app/src/shared/beta.json
  cp current.zip baseline.zip
  zip -q baseline.zip resources/app/package.json resources/app/src/shared/beta.json
  mkdir -p "$(dirname "$baseline")"
  cp baseline.zip "$baseline"
fi
