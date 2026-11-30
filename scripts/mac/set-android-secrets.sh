#!/usr/bin/env bash
# Run on the Mac that built the signed Android APKs (it has mobile/android/key.properties and the
# upload keystore). Sends the signing details to GitHub Actions secrets and prints ONLY the
# public certificate fingerprints, which are safe to paste back.
#
#   scripts/mac/set-android-secrets.sh [--dry-run] [path/to/key.properties]
#
# Needs: keytool (comes with the JDK / Android Studio), and for the upload step the GitHub CLI
# (`brew install gh && gh auth login`) logged in as someone allowed to edit repo secrets.
# --dry-run only prints the fingerprints and sets nothing.
set -euo pipefail

REPO="real-rohit/AiCRM-Workspace"
DRY=0
if [ "${1:-}" = "--dry-run" ]; then DRY=1; shift; fi

PROPS="${1:-}"
if [ -z "$PROPS" ]; then
  for c in mobile/android/key.properties android/key.properties; do
    [ -f "$c" ] && PROPS="$c" && break
  done
fi
[ -f "$PROPS" ] || { echo "key.properties not found. Pass its path as the argument." >&2; exit 1; }

prop() { sed -n "s/^$1=//p" "$PROPS" | head -n1; }
STORE_FILE="$(prop storeFile)"
STORE_PASSWORD="$(prop storePassword)"
KEY_ALIAS="$(prop keyAlias)"
KEY_PASSWORD="$(prop keyPassword)"
for v in STORE_FILE STORE_PASSWORD KEY_ALIAS KEY_PASSWORD; do
  [ -n "${!v}" ] || { echo "$v is empty in $PROPS" >&2; exit 1; }
done

# storeFile may be absolute, ~/..., or relative to android/ or android/app/.
STORE_FILE="${STORE_FILE/#\~/$HOME}"
if [ ! -f "$STORE_FILE" ]; then
  base="$(cd "$(dirname "$PROPS")" && pwd)"
  for c in "$base/$STORE_FILE" "$base/app/$STORE_FILE"; do
    [ -f "$c" ] && STORE_FILE="$c" && break
  done
fi
[ -f "$STORE_FILE" ] || { echo "Keystore file not found: $STORE_FILE" >&2; exit 1; }

echo "Keystore : $(basename "$STORE_FILE")"
echo "Key alias: $KEY_ALIAS"
echo
echo "Certificate fingerprints (public, send these back):"
STOREPASS="$STORE_PASSWORD" keytool -list -v -keystore "$STORE_FILE" -alias "$KEY_ALIAS" \
  -storepass:env STOREPASS 2>/dev/null | grep -E "SHA1:|SHA256:|Valid from" \
  || { echo "keytool could not open the keystore with the passwords in $PROPS" >&2; exit 1; }

if [ "$DRY" = "1" ]; then echo; echo "Dry run: no secrets were set."; exit 0; fi

command -v gh >/dev/null || { echo "Install the GitHub CLI first: brew install gh && gh auth login" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Run: gh auth login" >&2; exit 1; }

echo
base64 < "$STORE_FILE" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64 --repo "$REPO"
printf '%s' "$STORE_PASSWORD" | gh secret set ANDROID_STORE_PASSWORD --repo "$REPO"
printf '%s' "$KEY_ALIAS"      | gh secret set ANDROID_KEY_ALIAS --repo "$REPO"
printf '%s' "$KEY_PASSWORD"   | gh secret set ANDROID_KEY_PASSWORD --repo "$REPO"
echo
echo "Done: ANDROID_KEYSTORE_BASE64, ANDROID_STORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD set on $REPO."
