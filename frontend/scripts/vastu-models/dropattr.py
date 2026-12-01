# dropattr.py in.glb out.glb: keep only POSITION (so weld can merge corners; normals are rebuilt after simplifying),
# and drop material textures (they would need the UVs). For dense models whose UV seams stop simplification.
import sys, json, struct
b = open(sys.argv[1], 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; g = json.loads(b[20:20 + n]); rest = b[20 + n:]
for m in g['meshes']:
    for p in m['primitives']: p['attributes'] = {'POSITION': p['attributes']['POSITION']}
for m in g['materials']:
    pbr = m.get('pbrMetallicRoughness', {})
    for k in ('baseColorTexture', 'metallicRoughnessTexture'): pbr.pop(k, None)
    for k in ('normalTexture', 'occlusionTexture', 'emissiveTexture'): m.pop(k, None)
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((-len(js)) % 4)
with open(sys.argv[2], 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + len(rest))); f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js); f.write(rest)
