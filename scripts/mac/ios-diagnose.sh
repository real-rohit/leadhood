#!/usr/bin/env bash
# Only needed when a Codemagic iOS build fails and its log is not enough. Reproduces the build on
# a Mac without signing and prints the last lines. Output contains no secrets.
#
#   scripts/mac/ios-diagnose.sh        (run from anywhere inside the repo)
set -uo pipefail
cd "$(git rev-parse --show-toplevel)/mobile"
echo "== Versions =="
sw_vers -productVersion; xcodebuild -version; pod --version; flutter --version | head -n1
echo; echo "== Repo =="
git log -1 --format='%h %s'; git status --short | head -n 5
echo; echo "== flutter pub get =="
flutter pub get 2>&1 | tail -n 3
echo; echo "== pod install =="
( cd ios && pod install 2>&1 | tail -n 8 )
echo; echo "== flutter build ios --release --no-codesign (last 60 lines) =="
flutter build ios --release --no-codesign 2>&1 | tail -n 60
