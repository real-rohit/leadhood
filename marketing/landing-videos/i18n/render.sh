#!/usr/bin/env bash
# Renders the translated job videos: one reel per language, cut into the six loops + posters.
#   i18n/render.sh            every language in i18n/fonts.json
#   i18n/render.sh ar hi      some
# Output: frontend/public/marketing/employee/<lang>/<job>.mp4 + <job>.jpg
set -euo pipefail
cd "$(dirname "$0")/.."
LANGS=("$@")
[ ${#LANGS[@]} -eq 0 ] && LANGS=($(node -e 'console.log(Object.keys(require("./i18n/fonts.json")).join(" "))'))
node i18n/build.mjs "${LANGS[@]}"
for L in "${LANGS[@]}"; do
  O=../../frontend/public/marketing/employee/$L
  mkdir -p "$O"
  (cd .i18n/$L && npx --yes hyperframes@0.9.37 render --workers "${WORKERS:-2}" --quality delivery -o renders/reel.mp4)
  i=0
  for j in sales followups social ads studio operations; do
    s=$((i * 300))
    ffmpeg -v error -y -i .i18n/$L/renders/reel.mp4 -vf "trim=start_frame=$s:end_frame=$((s + 300)),setpts=PTS-STARTPTS" \
      -an -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -profile:v high -movflags +faststart "$O/$j.mp4"
    i=$((i + 1))
  done
  for p in sales:8.6 followups:8.6 social:4.6 ads:7.9 studio:6.2 operations:8.7; do
    ffmpeg -v error -y -ss "${p##*:}" -i "$O/${p%%:*}.mp4" -frames:v 1 -q:v 4 "$O/${p%%:*}.jpg"
  done
  echo "$L: $(du -sh "$O" | cut -f1)"
done
