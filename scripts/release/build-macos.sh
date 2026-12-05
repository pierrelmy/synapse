#!/usr/bin/env bash
set -euo pipefail

version=${1:?Usage: bash scripts/release/build-macos.sh X.Y.Z}
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "La version doit respecter le format X.Y.Z." >&2
  exit 1
fi

cd "$(dirname "$0")/../.."
signing_mode=${MACOS_SIGNING_MODE:-ad-hoc}
notary_dir=
mount_dir=
cleanup() {
  if [[ -n "$mount_dir" ]]; then
    hdiutil detach "$mount_dir" -quiet || true
    rmdir "$mount_dir" || true
  fi
  if [[ -n "$notary_dir" ]]; then
    rm -f "$notary_dir/AuthKey.p8"
    rmdir "$notary_dir"
  fi
}
trap cleanup EXIT

case "$signing_mode" in
  ad-hoc)
    # Tauri attempts to import a certificate even if the CI variable is empty.
    unset APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD
    unset APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH APPLE_NOTARY_KEY
    unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID
    export APPLE_SIGNING_IDENTITY=-
    ;;
  developer-id)
    : "${APPLE_CERTIFICATE:?Certificat Developer ID manquant}"
    : "${APPLE_CERTIFICATE_PASSWORD:?Mot de passe du certificat manquant}"
    : "${APPLE_SIGNING_IDENTITY:?Identité Developer ID manquante}"
    : "${APPLE_API_KEY:?Identifiant de la clé de notarisation manquant}"
    : "${APPLE_API_ISSUER:?Identifiant de l’émetteur manquant}"
    : "${APPLE_NOTARY_KEY:?Clé privée de notarisation manquante}"
    if [[ "$APPLE_SIGNING_IDENTITY" != "Developer ID Application:"* ]]; then
      echo "Une identité Developer ID Application est requise." >&2
      exit 1
    fi
    notary_dir=$(mktemp -d "${TMPDIR:-/tmp}/synapse-notary.XXXXXX")
    export APPLE_API_KEY_PATH="$notary_dir/AuthKey.p8"
    (umask 077; printf '%s\n' "$APPLE_NOTARY_KEY" > "$APPLE_API_KEY_PATH")
    unset APPLE_NOTARY_KEY
    ;;
  *)
    echo "Mode de signature inconnu : $signing_mode" >&2
    exit 1
    ;;
esac

updater_artifacts=false
if [[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]]; then
  updater_artifacts=true
fi
npm run tauri -- build --target aarch64-apple-darwin --bundles app,dmg --ci \
  --config "{\"version\":\"$version\",\"bundle\":{\"createUpdaterArtifacts\":$updater_artifacts}}" -- --locked

bundle_dir=src-tauri/target/aarch64-apple-darwin/release/bundle
dmg="$bundle_dir/dmg/Synapse_${version}_aarch64.dmg"
test -f "$dmg"

if [[ "$signing_mode" == developer-id ]]; then
  if ! xcrun stapler validate "$dmg"; then
    xcrun notarytool submit "$dmg" --key "$APPLE_API_KEY_PATH" \
      --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER" --wait
    xcrun stapler staple "$dmg"
  fi
  xcrun stapler validate "$dmg"
fi

hdiutil verify "$dmg"
mount_dir=$(mktemp -d "${TMPDIR:-/tmp}/synapse-dmg.XXXXXX")
hdiutil attach "$dmg" -readonly -nobrowse -mountpoint "$mount_dir" -quiet
app="$mount_dir/Synapse.app"
plist="$app/Contents/Info.plist"
bundle_version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")
bundle_id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")
executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$plist")
test "$bundle_version" = "$version"
test "$bundle_id" = com.pierre.tauri-app
test "$(lipo -archs "$app/Contents/MacOS/$executable")" = arm64
codesign --verify --deep --strict "$app"
if [[ "$signing_mode" == developer-id ]]; then
  spctl --assess --type execute "$app"
fi

mkdir -p release-out
name="Synapse-$version-macos-arm64.dmg"
cp "$dmg" "release-out/$name"
(cd release-out; shasum -a 256 "$name" > "$name.sha256")

if [[ "$updater_artifacts" == true ]]; then
  archive="$bundle_dir/macos/Synapse.app.tar.gz"
  test -s "$archive.sig"
  gzip -t "$archive"
  update_name="Synapse-$version-macos-arm64.app.tar.gz"
  cp "$archive" "release-out/$update_name"
  cp "$archive.sig" "release-out/$update_name.sig"
fi
