#!/usr/bin/env bash
# Original synthetic-media fixture tooling ONLY, not a production media worker.
set -euo pipefail
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_OS:-}" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo 'CI_FFMPEG_REQUIRES_GITHUB_LINUX_X64' >&2
  exit 1
fi
# The autobuild tags are pruned (autobuild-2026-11-07-12-47 now answers 404),
# so the release name cannot be pinned. The asset name is stable per FFmpeg
# branch and the release publishes checksums.sha256: the download is accepted
# only when its digest matches that published entry.
release=latest
asset=ffmpeg-n8.1-latest-linux64-gpl-8.1.tar.xz
base="https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/$release"
root="$GITHUB_WORKSPACE/.cache/fixture-tools"
mkdir -p "$root/ffmpeg"
archive="$root/$asset"
checksums="$root/checksums.sha256"
trap 'rm -f "$archive" "$checksums"' EXIT
curl --fail --location --retry 2 --connect-timeout 20 --max-time 240 --proto '=https' --proto-redir '=https' \
  "$base/$asset" --output "$archive"
curl --fail --location --retry 2 --connect-timeout 20 --max-time 60 --proto '=https' --proto-redir '=https' \
  "$base/checksums.sha256" --output "$checksums"
expected="$(awk -v n="$asset" '$2 == n { print $1 }' "$checksums")"
if [[ -z "$expected" ]]; then
  echo 'CI_FFMPEG_CHECKSUM_MISSING' >&2
  exit 1
fi
printf '%s  %s\n' "$expected" "$archive" | sha256sum --check --status
# Explicit member only; no extraction of arbitrary paths or installer execution.
member="${asset%.tar.xz}/bin/ffmpeg"
tar -xJf "$archive" -C "$root/ffmpeg" --strip-components=2 "$member"
chmod 755 "$root/ffmpeg/ffmpeg"
"$root/ffmpeg/ffmpeg" -version
printf '%s\n' "$root/ffmpeg" >> "$GITHUB_PATH"
printf '%s\n' '::notice title=CI FFmpeg::8.1 branch build; SHA256 verified against the release checksums.sha256; synthetic fixture use only'
