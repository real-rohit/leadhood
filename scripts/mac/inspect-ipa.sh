#!/usr/bin/env bash
# Prints what is actually inside a built iOS app: version, permissions text keys, and the
# signing entitlements (push notifications!). Output contains no secrets.
#
#   scripts/mac/inspect-ipa.sh path/to/VentaIQ.ipa
#
# Get the .ipa from the Codemagic build's Artifacts section. Mac only (uses codesign/security).
set -euo pipefail
IPA="${1:?Usage: inspect-ipa.sh path/to/App.ipa}"
[ -f "$IPA" ] || { echo "Not found: $IPA" >&2; exit 1; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
unzip -q "$IPA" -d "$TMP"
APP="$(ls -d "$TMP"/Payload/*.app | head -n1)"
PB=/usr/libexec/PlistBuddy

echo "== App =="
for k in CFBundleIdentifier CFBundleShortVersionString CFBundleVersion MinimumOSVersion ITSAppUsesNonExemptEncryption; do
  printf '%-32s %s\n' "$k" "$($PB -c "Print :$k" "$APP/Info.plist" 2>/dev/null || echo '(missing)')"
done

echo; echo "== Usage-description keys in Info.plist =="
plutil -convert xml1 -o - "$APP/Info.plist" | grep -o '<key>NS[A-Za-z]*UsageDescription</key>' | sed 's/<[^>]*>//g' | sort

echo; echo "== Signing entitlements (what the app was signed with) =="
codesign -d --entitlements :- "$APP" 2>/dev/null | plutil -p - 2>/dev/null || echo "(could not read entitlements)"

echo; echo "== Provisioning profile =="
PROFILE="$APP/embedded.mobileprovision"
if [ -f "$PROFILE" ]; then
  security cms -D -i "$PROFILE" > "$TMP/profile.plist" 2>/dev/null
  for k in Name TeamIdentifier ExpirationDate; do
    printf '%-22s %s\n' "$k" "$($PB -c "Print :$k" "$TMP/profile.plist" 2>/dev/null | tr '\n' ' ')"
  done
  for k in aps-environment get-task-allow; do
    printf '%-22s %s\n' "$k" "$($PB -c "Print :Entitlements:$k" "$TMP/profile.plist" 2>/dev/null || echo '(not in profile)')"
  done
else
  echo "(no embedded.mobileprovision)"
fi
