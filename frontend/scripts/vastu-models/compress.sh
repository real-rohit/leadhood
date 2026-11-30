#!/bin/zsh
# compress.sh <raw.glb> <out.glb> [simplify-error] [texture-size]
# Simplify + meshopt-compress the geometry and turn textures into WebP (needs @gltf-transform/cli 4: `npm i @gltf-transform/cli@4`).
npx gltf-transform optimize "$1" "$2" --compress meshopt --texture-compress webp --texture-size ${4:-1024} --simplify-error ${3:-0.0005} --instance false > /dev/null 2>&1
ls -l "$2" | awk '{printf "%s %.0fKB\n", $9, $5/1024}'
