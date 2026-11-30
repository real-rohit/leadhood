#!/bin/zsh
# finish.sh <raw.glb> <out.glb>: compress, retrying harder until the GLB is <= 2 MB.
GT=${GT_DIR:-${0:A:h:h}/gt}
for lvl in "1024 0.0005 0" "1024 0.002 0" "512 0.002 0" "512 0.005 0.3" "512 0.01 0.1" "256 0.02 0.05"; do
  set -- "$1" "$2" ${=lvl}
  (cd $GT && npx gltf-transform optimize "$1" "$2" --compress meshopt --texture-compress webp --texture-size $3 --simplify-error $4 --simplify-ratio $5 --instance false > /dev/null 2>&1)
  [ -f "$2" ] && [ $(stat -f %z "$2") -le 2000000 ] && break
done
ls -l "$2" | awk -v l="$3/$4/$5" '{printf "%s %.0fKB %s\n", $9, $5/1024, l}'
