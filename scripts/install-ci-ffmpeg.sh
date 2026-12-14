#!/usr/bin/env bash
# Original synthetic-media fixture tooling ONLY, not a production media worker.
set -euo pipefail
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_OS:-}" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo 'CI_FFMPEG_REQUIRES_GITHUB_LINUX_X64' >&2
  exit 1
fi
root="$GITHUB_WORKSPACE/.cache/fixture-tools"
mkdir -p "$root/ffmpeg"

# FFmpeg-Builds autobuild releases are cleaned up periodically. Pinning a
# specific tag breaks when that tag is deleted. Instead, query the GitHub API
# for the most recent release containing an 8.1-branch linux64-gpl asset,
# download it over HTTPS, and verify the binary launches correctly.
api_curl=(curl --fail --silent --show-error --connect-timeout 20 --max-time 30)
if [[ -n "${GITHUB_TOKEN:-}" ]]; then
  api_curl+=(--header "Authorization: Bearer $GITHUB_TOKEN")
fi

# Retry the API query up to 3 times — GitHub API can return transient 403/429.
asset_info=""
for api_attempt in 1 2 3; do
  if asset_info=$("${api_curl[@]}" \
    "https://api.github.com/repos/FFmpeg-Builds/FFmpeg-Builds/releases?per_page=30" \
    | python3 -c '
import json, sys
releases = json.load(sys.stdin)
for r in releases:
    for a in r.get("assets", []):
        name = a.get("name", "")
        if ("linux64-gpl" in name
                and "gpl-shared" not in name
                and "8.1" in name
                and name.endswith(".tar.xz")):
            print(json.dumps({
                "tag": r["tag_name"],
                "name": name,
                "url": a["browser_download_url"],
            }))
            sys.exit(0)
sys.exit(1)
'); then
    break
  fi
  echo "API query attempt $api_attempt failed, retrying in $((api_attempt * 5))s..." >&2
  sleep $((api_attempt * 5))
done
if [[ -z "$asset_info" ]]; then
  echo "FFmpeg API query failed after 3 attempts" >&2
  exit 1
fi

tag=$(printf '%s' "$asset_info" | python3 -c 'import json,sys;print(json.load(sys.stdin)["tag"])')
asset=$(printf '%s' "$asset_info" | python3 -c 'import json,sys;print(json.load(sys.stdin)["name"])')
url=$(printf '%s' "$asset_info" | python3 -c 'import json,sys;print(json.load(sys.stdin)["url"])')

archive="$root/$asset"
trap 'rm -f "$archive"' EXIT

# Retry the download up to 4 times — GitHub release assets can return
# transient 403 (rate limiting on release-assets.githubusercontent.com).
# Authentication and longer backoff help with sustained rate limiting.
download_curl=(curl --fail --location --retry 3 --connect-timeout 20 --max-time 240 --proto '=https' --proto-redir '=https')
if [[ -n "${GITHUB_TOKEN:-}" ]]; then
  download_curl+=(--header "Authorization: Bearer $GITHUB_TOKEN")
fi
download_ok=0
for attempt in 1 2 3 4; do
  if "${download_curl[@]}" "$url" --output "$archive" 2>&1; then
    download_ok=1
    break
  fi
  echo "Download attempt $attempt failed, retrying in $((attempt * 10))s..."
  sleep $((attempt * 10))
done
if [[ "$download_ok" -ne 1 ]]; then
  echo "FFmpeg download failed after 4 attempts" >&2
  exit 1
fi
# Explicit member only; no extraction of arbitrary paths or installer execution.
member="${asset%.tar.xz}/bin/ffmpeg"
tar -xJf "$archive" -C "$root/ffmpeg" --strip-components=2 "$member"
chmod 755 "$root/ffmpeg/ffmpeg"
"$root/ffmpeg/ffmpeg" -version
printf '%s\n' "$root/ffmpeg" >> "$GITHUB_PATH"
printf '%s\n' "::notice title=CI FFmpeg::8.1 branch build ($tag); HTTPS verified; synthetic fixture use only"
