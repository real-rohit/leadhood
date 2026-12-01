# addnormals.py in.glb out.glb: add smooth vertex normals to indexed primitives that have none (uncompressed GLB).
import sys, json, struct
import numpy as np
b = open(sys.argv[1], 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; g = json.loads(b[20:20 + n])
bin0 = 20 + n + 8; blob = bytearray(b[bin0:bin0 + struct.unpack('<I', b[20 + n:24 + n])[0]])
COMP = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
def read(ai):
    a = g['accessors'][ai]; v = g['bufferViews'][a['bufferView']]
    dt = COMP[a['componentType']]; k = NC[a['type']]
    off = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    return np.frombuffer(bytes(blob[off:off + a['count'] * k * np.dtype(dt).itemsize]), dtype=dt).reshape(-1, k) if k > 1 else \
        np.frombuffer(bytes(blob[off:off + a['count'] * np.dtype(dt).itemsize]), dtype=dt)
for m in g['meshes']:
    for p in m['primitives']:
        if 'NORMAL' in p['attributes'] or 'indices' not in p: continue
        pos = read(p['attributes']['POSITION']).astype(np.float64); idx = read(p['indices']).astype(np.int64).reshape(-1, 3)
        fn = np.cross(pos[idx[:, 1]] - pos[idx[:, 0]], pos[idx[:, 2]] - pos[idx[:, 0]])
        nr = np.zeros_like(pos)
        for c in range(3): np.add.at(nr, idx[:, c], fn)
        l = np.linalg.norm(nr, axis=1, keepdims=True); l[l == 0] = 1
        data = (nr / l).astype(np.float32).tobytes()
        while len(blob) % 4: blob.append(0)
        g['bufferViews'].append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data), 'target': 34962})
        blob += data
        g['accessors'].append({'bufferView': len(g['bufferViews']) - 1, 'componentType': 5126, 'count': len(pos), 'type': 'VEC3'})
        p['attributes']['NORMAL'] = len(g['accessors']) - 1
while len(blob) % 4: blob.append(0)
g['buffers'][0]['byteLength'] = len(blob)
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((-len(js)) % 4)
with open(sys.argv[2], 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)))
    f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js); f.write(struct.pack('<II', len(blob), 0x004E4942)); f.write(bytes(blob))
