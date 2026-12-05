#!/usr/bin/env bash
set -euo pipefail

expected_commit=${1:?Commit du workflow manquant}
cd "$(dirname "$0")/../.."

version=$(cat release-out/version.txt)
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "Version d’artefact invalide." >&2
  exit 1
fi

tag="v$version"
commit=$(cat release-out/commit.txt)
test "$commit" = "$expected_commit"
test "$(git rev-parse "refs/tags/$tag^{commit}")" = "$commit"
git merge-base --is-ancestor "$commit" origin/main

name="Synapse-$version-macos-arm64.dmg"
expected_checksum=$(cat "release-out/$name.sha256")
actual_checksum=$(cd release-out; shasum -a 256 "$name")
test "$expected_checksum" = "$actual_checksum"

files=("release-out/$name" "release-out/$name.sha256")
if [[ -f release-out/latest.json ]]; then
  archive="Synapse-$version-macos-arm64.app.tar.gz"
  signature=$(cat "release-out/$archive.sig")
  gzip -t "release-out/$archive"
  jq -e --arg version "$version" --arg signature "$signature" \
    --arg url "https://github.com/${GITHUB_REPOSITORY:-pierrelmy/synapse}/releases/download/$tag/$archive" \
    '.version == $version and .platforms["darwin-aarch64"] == {url: $url, signature: $signature}' \
    release-out/latest.json >/dev/null
  files+=("release-out/$archive" "release-out/$archive.sig" "release-out/latest.json")
fi
expected_assets=$(printf '%s\n' "${files[@]##*/}" | jq -R . | jq -s .)

# Une erreur API autre qu’une absence de release doit interrompre la reprise.
if release=$(gh release view "$tag" --json isDraft,assets 2>&1); then
  if [[ "$(jq -r '.isDraft' <<< "$release")" == false ]]; then
    if jq -e --argjson expected "$expected_assets" \
      '($expected - [.assets[] | select(.state == "uploaded") | .name]) | length == 0' <<< "$release" >/dev/null; then
      echo "La release $tag est déjà publiée et complète."
      exit 0
    fi
    echo "La release $tag est déjà publique et ses fichiers sont incomplets." >&2
    exit 1
  fi
else
  if [[ "$release" != *"release not found"* ]]; then
    printf '%s\n' "$release" >&2
    exit 1
  fi
  gh release create "$tag" --verify-tag --draft --title "Synapse $tag" --notes-file release-out/notes.md
fi

gh release upload "$tag" "${files[@]}" --clobber
gh release edit "$tag" --draft=false
