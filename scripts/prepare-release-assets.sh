#!/usr/bin/env bash
# Collects the files a tagged release publishes into one flat directory.
# Usage: prepare-release-assets.sh <artifacts-dir> <output-dir>
# Needs GITHUB_REPOSITORY and an authenticated gh to reuse macOS runtimes.
set -euo pipefail

source_dir="$1"
output_dir="$2"
root="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$output_dir"

while IFS= read -r file; do
  # GitHub turns spaces into dots, but the update manifests expect dashes.
  name="$(basename "$file" | tr ' ' '-')"
  [ -f "$output_dir/$name" ] || cp "$file" "$output_dir/$name"
done < <(find "$source_dir" -type f \( \
  -name "*Setup*.exe" -o \
  -name "*Setup*.exe.blockmap" -o \
  -name "*.AppImage" -o \
  -name "*.AppImage.blockmap" -o \
  -name "vellium-teratts-v2-runtime-*" -o \
  -name "vellium-whisper-*.tar.gz" -o \
  -name "latest.yml" -o -name "latest-linux.yml" -o \
  -name "b.yml" -o -name "b-linux.yml" -o \
  -name "novell.yml" -o -name "novell-linux.yml" \
\) | sort)

for pattern in "*Setup*.exe" "*.AppImage"; do
  if [ -z "$(find "$output_dir" -name "$pattern")" ]; then
    echo "Missing release asset: $pattern" >&2
    exit 1
  fi
done

# The app downloads speech runtimes from the release of its own version, so every
# release must carry them. They only change when their version is bumped.
teratts_version="$(sed -n 's/^RUNTIME_VERSION = "\(.*\)"$/\1/p' "$root/scripts/build-teratts-runtime.py")"
whisper_version="$(sed -n 's/^const WHISPER_VERSION = "\(.*\)";$/\1/p' "$root/electron/localModelInstaller.ts")"
if [ -z "$teratts_version" ] || [ -z "$whisper_version" ]; then
  echo "Could not read the speech runtime versions from the sources" >&2
  exit 1
fi
for arch in arm64 x64; do
  for name in \
    "vellium-teratts-v2-runtime-v${teratts_version}-macos-${arch}.tar.gz" \
    "vellium-whisper-${whisper_version}-macos-${arch}.tar.gz"; do
    [ -f "$output_dir/$name" ] && continue
    tag="$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
      --jq "[.[] | select(.draft | not) | select(any(.assets[]; .name == \"$name\")) | .tag_name][0] // empty")"
    if [ -z "$tag" ]; then
      echo "No published release contains $name. Run this workflow manually to build it, then attach it to a release." >&2
      exit 1
    fi
    echo "Reusing $name from $tag"
    gh release download "$tag" --repo "$GITHUB_REPOSITORY" --pattern "$name" --dir "$output_dir"
  done
done

# An update manifest pointing at a file that is not published breaks updates.
for manifest in "$output_dir"/*.yml; do
  [ -f "$manifest" ] || continue
  while IFS= read -r url; do
    if [ ! -f "$output_dir/$url" ]; then
      echo "$(basename "$manifest") points to a missing asset: $url" >&2
      exit 1
    fi
  done < <(sed -n 's/^ *- url: *//p' "$manifest" | tr -d "'\"\r")
done

ls -la "$output_dir"
