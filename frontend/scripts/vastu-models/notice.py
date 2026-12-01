# notice.py <scratch> <public-dir>: rewrite NOTICE.txt for both NVIDIA packs with every GLB and its source.
import sys, os, json, re
S, D = sys.argv[1], sys.argv[2]
old = open(os.path.join(D, 'NOTICE.txt')).read()
first = re.findall(r'^  (\S+\.glb)\s+\d+ KB  <- (.+)$', old, re.M)  # the first 22 (kept as they were)
gen = json.load(open(os.path.join(S, 'gen-notice.json')))
rows = [(f, os.path.getsize(os.path.join(D, f)), s) for f, s in first if not any(g[0] == f for g in gen)] + [tuple(g) for g in gen]
rows = [r for r in rows if os.path.exists(os.path.join(D, r[0]))]
total = sum(r[1] for r in rows)
head = f"""3D furniture models in this folder
==================================

The .glb files here are Derivative Models made from two NVIDIA Omniverse content packs:
  - "Residential Assets Pack" (Residential_NVD@10012, https://d4i3qtqj3r0z5.cloudfront.net/Residential_NVD%4010012.zip)
  - "SimReady Furniture & Misc" (SimReady_Furniture_Misc_01_NVD@10010,
    https://d4i3qtqj3r0z5.cloudfront.net/SimReady_Furniture_Misc_01_NVD%4010010.zip) — rows marked "SimReady" below.
Copyright (c) NVIDIA Corporation. All rights reserved.

Both packs are licensed under the NVIDIA Omniverse License Agreement:
https://docs.omniverse.nvidia.com/platform/latest/common/NVIDIA_Omniverse_License_Agreement.html
(each pack's PACKAGE-LICENSES file points there). Under its product-specific terms the models may be modified
into Derivative Models and distributed as part of a customer product, including as a service on our servers.
They are used here only inside the VentaIQ Vastu house planner (3D walk mode and the Interior Design library) and
are not offered as stand-alone assets.

Changes made: converted from USD (OmniPBR / SimPBR materials) to glTF 2.0 binary, turned to Y-up metres with the
origin at the centre of the footprint on the floor, meshes simplified and meshopt-compressed, textures resized to
<= 1024 px (some 512 / 256 px) and stored as WebP (gltf-transform); some large normal / roughness maps were left
out; the chandelier's bead ornamentation was removed and the round mirror and wall clock were stood upright.
Thumbnails in thumbs/ are renders of these models. Converter: frontend/scripts/vastu-models/.

Files ({len(rows)} models, {total / 1e6:.1f} MB; GLB <- source USD in the pack):
"""
body = ''.join(f"  {f:<34} {b // 1024:>6} KB  <- {s}\n" for f, b, s in rows)
tail = "\nNVIDIA, Omniverse and the source asset names are trademarks or names of NVIDIA Corporation; no endorsement is implied.\n"
open(os.path.join(D, 'NOTICE.txt'), 'w').write(head + body + tail)
print(len(rows), 'rows', round(total / 1e6, 1), 'MB')
