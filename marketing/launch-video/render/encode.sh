#!/usr/bin/env bash
# Builds every deliverable from the rendered picture (render.mjs video …) and the audio stems.
#
#   render/encode.sh <master_video.mkv> <out_dir>
#
# Loudness: −14 LUFS integrated, −2 dBTP before AAC (≤ −1 dBTP after), two-pass loudnorm, 48 kHz.
set -euo pipefail
SRC="$1"
OUT="$2"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
AUD="$HERE/audio/out"
mkdir -p "$OUT/audio" "$OUT/preview"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

norm() { # in.wav out.wav — two-pass EBU R128 normalisation
  local stats
  stats=$(ffmpeg -hide_banner -nostats -i "$1" -af loudnorm=I=-14:TP=-2.0:LRA=11:print_format=json -f null - 2>&1 | sed -n '/{/,/}/p')
  local mi mtp mlra mth off
  mi=$(echo "$stats" | python3 -c 'import json,sys; print(json.load(sys.stdin)["input_i"])')
  mtp=$(echo "$stats" | python3 -c 'import json,sys; print(json.load(sys.stdin)["input_tp"])')
  mlra=$(echo "$stats" | python3 -c 'import json,sys; print(json.load(sys.stdin)["input_lra"])')
  mth=$(echo "$stats" | python3 -c 'import json,sys; print(json.load(sys.stdin)["input_thresh"])')
  off=$(echo "$stats" | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_offset"])')
  ffmpeg -hide_banner -loglevel error -y -i "$1" \
    -af "loudnorm=I=-14:TP=-2.0:LRA=11:measured_I=$mi:measured_TP=$mtp:measured_LRA=$mlra:measured_thresh=$mth:offset=$off:linear=true,aresample=48000" \
    -c:a pcm_s24le "$2"
}

norm "$AUD/mix.wav" "$TMP/mix.wav"
[ -f "$AUD/mix_vo.wav" ] && norm "$AUD/mix_vo.wav" "$TMP/mix_vo.wav"

COMMON=(-map 0:v:0 -c:v libx264 -profile:v high -pix_fmt yuv420p -r 60 -movflags +faststart -color_primaries bt709 -color_trc bt709 -colorspace bt709)

# 1) High-quality master (with sound)
ffmpeg -hide_banner -loglevel error -y -i "$SRC" -i "$TMP/mix.wav" "${COMMON[@]}" -preset slow -crf 12 -tune film \
  -map 1:a:0 -c:a aac -b:a 320k -shortest "$OUT/VentaIQ_Launch_1080p60_Master.mp4"

# 2) Web / social (with sound)
ffmpeg -hide_banner -loglevel error -y -i "$SRC" -i "$TMP/mix.wav" "${COMMON[@]}" -preset slow -crf 19 -maxrate 14M -bufsize 28M \
  -map 1:a:0 -c:a aac -b:a 256k -shortest "$OUT/VentaIQ_Launch_1080p60_Web.mp4"

# 3) Web / social, no sound (autoplay hero sections)
ffmpeg -hide_banner -loglevel error -y -i "$OUT/VentaIQ_Launch_1080p60_Web.mp4" -map 0:v:0 -c copy -an -movflags +faststart \
  "$OUT/VentaIQ_Launch_1080p60_Web_NoSound.mp4"

# 4) Web / social with voiceover
if [ -f "$TMP/mix_vo.wav" ]; then
  ffmpeg -hide_banner -loglevel error -y -i "$OUT/VentaIQ_Launch_1080p60_Web.mp4" -i "$TMP/mix_vo.wav" -map 0:v:0 -map 1:a:0 \
    -c:v copy -c:a aac -b:a 256k -shortest -movflags +faststart "$OUT/VentaIQ_Launch_1080p60_Web_Voiceover.mp4"
fi

# 5) Low-resolution review preview
ffmpeg -hide_banner -loglevel error -y -i "$OUT/VentaIQ_Launch_1080p60_Web.mp4" -vf "scale=960:540:flags=lanczos,fps=30" \
  -c:v libx264 -preset medium -crf 23 -pix_fmt yuv420p -c:a aac -b:a 160k -movflags +faststart "$OUT/preview/VentaIQ_Launch_preview_540p30.mp4"

# 6) Audio stems (FLAC, lossless) + normalised mixes
for s in music sfx vo; do
  [ -f "$AUD/$s.wav" ] && ffmpeg -hide_banner -loglevel error -y -i "$AUD/$s.wav" -c:a flac "$OUT/audio/$s.flac"
done
ffmpeg -hide_banner -loglevel error -y -i "$TMP/mix.wav" -c:a flac "$OUT/audio/mix_-14LUFS.flac"
[ -f "$TMP/mix_vo.wav" ] && ffmpeg -hide_banner -loglevel error -y -i "$TMP/mix_vo.wav" -c:a flac "$OUT/audio/mix_voiceover_-14LUFS.flac"

ls -la "$OUT" "$OUT/audio" "$OUT/preview"
