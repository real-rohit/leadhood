# dropmat.py in.glb out.glb <material-substring>: remove primitives whose material name contains it (gltf-transform prunes the rest)
import sys, json, struct
b = open(sys.argv[1], 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; g = json.loads(b[20:20 + n]); rest = b[20 + n:]
for m in g['meshes']:
    m['primitives'] = [p for p in m['primitives'] if sys.argv[3] not in g['materials'][p['material']]['name']]
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((-len(js)) % 4)
with open(sys.argv[2], 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + len(rest))); f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js); f.write(rest)
