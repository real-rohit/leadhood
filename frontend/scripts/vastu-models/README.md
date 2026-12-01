# NVIDIA furniture → web GLB

Turns models of the NVIDIA Omniverse Residential Assets Pack into the small GLB files in
`frontend/public/vastu-models/` (listed in `src/components/vastu/lib/furnitureModels.ts`, credited in `NOTICE.txt`).

The pack is a 22.9 GB zip; never download it whole. `fetchconv.py` reads single entries over HTTP Range requests,
fetches one model's USD plus the textures it uses (UDIM tiles too), converts it, then deletes the raw files.

```
python3 -m venv venv && venv/bin/pip install usd-core numpy pillow
venv/bin/python -I fetchconv.py <empty-work-dir> <raw-out-dir> "Furniture/Sofas/Arnold.usd" "Decor/Mirrors/MirrorRound.usd=--rotx|90"
./compress.sh <raw-out-dir>/Arnold.raw.glb arnold-sofa.glb          # error 0.0005, 1024 px WebP
python3 -I dropmat.py in.raw.glb out.raw.glb ornamentation           # drop a material's meshes (chandelier beads)
```

`usd2glb.py`: meshes (world transforms, GeomSubset materials, fan-triangulated), normals, UVs (incl. OmniPBR
texture_scale and UDIM → atlas), OmniPBR / UsdPreviewSurface → glTF PBR (base colour, roughness / metallic / ORM,
normal map, opacity, emission). Output is Y-up metres, origin at the centre of the footprint on the floor.
Options: `--yaw DEG`, `--rotx DEG` (stand up a model lying flat), `--skip path-substring`, `--maxtex PX`.
Then set the model's `yaw` in furnitureModels.ts so its front faces +z, and its size (printed by the converter).

## Library (Interior Design studio)

- `catalog_data.py`: name, category, vastu kind, rooms, tags, wall height per converted model; `yaw.json`: front turns.
- Many workers: `fetchconv.py` per list (`PACK_URL` / `PACK_ROOT` env for the SimReady pack); non-colour maps over
  `TEXCAP_MB` (12) are skipped. `finish.sh` compresses, retrying harder until ≤ 2 MB.
- `gen.py <scratch> <frontend>`: writes the REAL_MODELS / REAL_ITEMS lines (spliced between the BEGIN / END markers
  with `splice.py`), copies the GLBs into public/vastu-models; `notice.py` rewrites NOTICE.txt.
- Thumbnails: `python3 thumbserver.py <dir-with-thumbs.html-and-GLBs> <out>` (port 8766), open `thumbs.html` in a
  browser; it renders each model (3/4 front view, transparent) to `<out>/<catalog id>.webp`, 256 px.
- Very dense meshes with UV seams on every vertex (SimReady Zag sofa): `dropattr.py` (positions only) → `weld` →
  `simplify --ratio 0.02` → `prune` → `addnormals.py` → `optimize --simplify false`.
