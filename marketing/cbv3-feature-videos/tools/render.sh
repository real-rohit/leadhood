#!/bin/bash
# Render one or more videos to the main checkout's marketing/cbv3-feature-videos/ folder.
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="/Users/harshitchoudhary/Desktop/AI CRM Workspace/marketing/cbv3-feature-videos"
mkdir -p "$OUT"
for v in "$@"; do
  (cd "$HERE/projects/$v" && npx hyperframes check --json > check.json && npx hyperframes render --quality delivery --fps 30 --quiet -o "$OUT/$v.mp4")
  ffprobe -v error -show_entries stream=codec_type,codec_name,width,height,duration:format=duration,size -of compact "$OUT/$v.mp4"
done
