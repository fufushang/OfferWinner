#!/usr/bin/env bash
# Build downloadable portable archives using the prepared Windows distribution.
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
output=${1:?Pass the releases directory served by the account API}
mkdir -p "$output"
output=$(cd "$output" && pwd)
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
win="$repo/dist/Interview-Assistant-win-x64"
publish() {
  unzip -tqq "$1"
  install -m 644 "$1" "$output/$2.pending"
  mv -f "$output/$2.pending" "$output/$2"
}
if [[ -n "${WINDOWS_ARCHIVE:-}" ]]; then
  cp "$WINDOWS_ARCHIVE" "$stage/windows.zip"
else
  (cd "$win" && zip -q -r "$stage/windows.zip" .)
fi
exec 9>"$output/.publish.lock"
flock -x 9
unzip -tqq "$stage/windows.zip"
python3 "$repo/backend/windows_releases.py" "$stage/windows.zip" "$output"
install -m 644 "$repo/tools/Install-Windows.ps1" "$output/Install-Windows.ps1.pending"
mv "$output/Install-Windows.ps1.pending" "$output/Install-Windows.ps1"
if [[ "${2:-}" == "--windows-only" ]]; then exit 0; fi
python3 "$repo/tools/package-legacy-download.py" "$stage/windows.zip" "$stage/legacy.zip"
publish "$stage/legacy.zip" Interview-Assistant-Windows-67b6dd0.zip
