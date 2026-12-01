#!/usr/bin/env bash
# Builds the deliverables from the rendered picture and audio/out/mix.wav (voice + music + sfx).
#
#   render/encode.sh <master_video.mkv> [out_dir=output]
#
# Loudness: two-pass EBU R128 to −16 LUFS integrated, −1.5 dBTP (web / phone playback).
set -euo pipefail
SRC="$1"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${2:-$HERE/output}"
AUD="$HERE/audio/out"
mkdir -p "$OUT"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

stats=$(ffmpeg -hide_banner -nostats -i "$AUD/mix.wav" -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/{/,/}/p')
j() { echo "$stats" | python3 -c "import json,sys; print(json.load(sys.stdin)['$1'])"; }
ffmpeg -hide_banner -loglevel error -y -i "$AUD/mix.wav" \
  -af "loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=$(j input_i):measured_TP=$(j input_tp):measured_LRA=$(j input_lra):measured_thresh=$(j input_thresh):offset=$(j target_offset):linear=true,aresample=48000" \
  -c:a pcm_s16le "$TMP/mix.wav"

V=(-map 0:v:0 -c:v libx264 -profile:v high -pix_fmt yuv420p -movflags +faststart -color_primaries bt709 -color_trc bt709 -colorspace bt709)
ffmpeg -hide_banner -loglevel error -y -i "$SRC" -i "$TMP/mix.wav" "${V[@]}" -preset slow -crf 18 -tune stillimage \
  -map 1:a:0 -c:a aac -b:a 192k -shortest "$OUT/VentaIQ_AI_Agent_Demo_1080p.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$OUT/VentaIQ_AI_Agent_Demo_1080p.mp4" -vf "scale=960:540:flags=lanczos" \
  -c:v libx264 -preset medium -crf 24 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart "$OUT/VentaIQ_AI_Agent_Demo_540p_preview.mp4"
cp "$TMP/mix.wav" "$OUT/VentaIQ_AI_Agent_mix_-16LUFS.wav"
ls -la "$OUT"
