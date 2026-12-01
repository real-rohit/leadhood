# USD (NVIDIA Omniverse assets, OmniPBR / UsdPreviewSurface) -> glTF binary (.glb).
# Y-up, metres, origin at the centre of the footprint on the floor. Textures resized to <= MAXTEX px (PNG/JPEG);
# gltf-transform later turns them into WebP and compresses the meshes.
# usage: python -I usd2glb.py in.usd out.glb [--maxtex 1024] [--yaw DEG]
import sys, os, json, struct, io, math, argparse
import numpy as np
from pxr import Usd, UsdGeom, UsdShade, Sdf, Gf
from PIL import Image

Image.MAX_IMAGE_PIXELS = None

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('dst')
ap.add_argument('--maxtex', type=int, default=1024)
ap.add_argument('--yaw', type=float, default=0.0, help='turn about Y (deg) after conversion, so the front faces +Z')
ap.add_argument('--rotx', type=float, default=0.0, help='tilt about X (deg) after the Y-up turn, e.g. 90 stands a mirror lying flat up')
ap.add_argument('--skip', default='', help='comma list of substrings: prims whose path contains one are dropped')
args = ap.parse_args()
# SimReady assets carry a thumbnail rig (backdrop, lights) under /Tagging: never part of the model.
skips = [s for s in args.skip.split(',') if s] + ['/Tagging/']

stage = Usd.Stage.Open(args.src)
mpu = UsdGeom.GetStageMetersPerUnit(stage) or 0.01
zup = UsdGeom.GetStageUpAxis(stage) == UsdGeom.Tokens.z
xc = UsdGeom.XformCache(Usd.TimeCode.Default())
src_dir = os.path.dirname(os.path.abspath(args.src))

# ---------------------------------------------------------------- materials
def resolve_asset(v):
    if v is None: return None
    p = v.resolvedPath or v.path
    if not p: return None
    if not os.path.isabs(p): p = os.path.join(src_dir, p)
    if '<UDIM>' in p:
        import glob, re
        tiles = sorted(glob.glob(glob.escape(p).replace('<UDIM>', '[0-9][0-9][0-9][0-9]')))
        return 'UDIM:' + p if tiles else None
    return p if os.path.exists(p) else None

def udim_tiles(p):
    import glob
    pat = p[5:]
    pre, post = pat.split('<UDIM>')
    out = {}
    for f in glob.glob(glob.escape(pat).replace('<UDIM>', '[0-9][0-9][0-9][0-9]')):
        n = int(f[len(pre):len(f) - len(post)]) - 1001
        out[(n % 10, n // 10)] = f
    return out

def inp(sh, name):
    i = sh.GetInput(name)
    if not i: return None
    src = i.GetConnectedSource() if i.HasConnectedSource() else None
    if src:
        o = src[0].GetPrim()
        s2 = UsdShade.Shader(o)
        if s2:
            # UsdUVTexture -> file / interface connections on the material
            f = s2.GetInput('file')
            if f: return ('tex', s2)
        oi = UsdShade.ConnectableAPI(o)
        a = o.GetAttribute('inputs:' + src[1])
        if a: return a.Get()
        return None
    return i.Get()

def surface_shader(mat):
    for ctx in ('mdl', '', 'ri'):
        try:
            s = mat.ComputeSurfaceSource([ctx] if ctx else [])[0]
        except Exception:
            s = None
        if s: return s
    for c in Usd.PrimRange(mat.GetPrim()):
        sh = UsdShade.Shader(c)
        if sh: return sh
    return None

def lin(c):
    return [float(x) for x in c][:3] if c is not None else None

def mat_spec(mat):
    """Plain dict of PBR inputs read from an OmniPBR or UsdPreviewSurface shader."""
    out = {'name': mat.GetPrim().GetName() if mat else 'default', 'color': [0.8, 0.8, 0.8], 'rough': 0.6, 'metal': 0.0,
           'colorTex': None, 'roughTex': None, 'metalTex': None, 'ormTex': None, 'normalTex': None, 'opacity': 1.0,
           'opacityTex': None, 'emissive': None, 'scale': [1.0, 1.0], 'offset': [0.0, 0.0], 'rot': 0.0, 'roughInfl': 1.0,
           'normalStrength': 1.0, 'tint': None}
    if not mat: return out
    sh = surface_shader(mat)
    if not sh: return out
    sid = sh.GetIdAttr().Get() if sh.GetIdAttr() else None
    names = {i.GetBaseName() for i in sh.GetInputs()}
    def g(n):
        return inp(sh, n) if n in names else None
    def tex(n):
        v = g(n)
        if isinstance(v, tuple): v = v[1].GetInput('file').Get()
        return resolve_asset(v) if isinstance(v, Sdf.AssetPath) else None
    if sid == 'UsdPreviewSurface':
        for n, k in (('diffuseColor', 'color'),):
            v = g(n)
            if isinstance(v, tuple): out['colorTex'] = resolve_asset(v[1].GetInput('file').Get())
            elif v is not None: out['color'] = lin(v)
        for n, k, t in (('roughness', 'rough', 'roughTex'), ('metallic', 'metal', 'metalTex'), ('opacity', 'opacity', 'opacityTex')):
            v = g(n)
            if isinstance(v, tuple): out[t] = resolve_asset(v[1].GetInput('file').Get())
            elif v is not None: out[k] = float(v)
        v = g('normal')
        if isinstance(v, tuple): out['normalTex'] = resolve_asset(v[1].GetInput('file').Get())
        v = g('emissiveColor')
        if v is not None and not isinstance(v, tuple) and max(v) > 0.01: out['emissive'] = lin(v)
        return out
    # OmniPBR / OmniSurface style MDL inputs
    c = g('diffuse_color_constant')
    if c is not None: out['color'] = lin(c)
    out['colorTex'] = tex('diffuse_texture')
    t = g('diffuse_tint')
    if t is not None: out['tint'] = lin(t)
    r = g('reflection_roughness_constant')
    if r is not None: out['rough'] = float(r)
    ri = g('reflection_roughness_texture_influence')
    if ri is not None: out['roughInfl'] = float(ri)
    out['roughTex'] = tex('reflectionroughness_texture')
    m = g('metallic_constant')
    if m is not None: out['metal'] = float(m)
    out['metalTex'] = tex('metallic_texture')
    if g('enable_ORM_texture'): out['ormTex'] = tex('ORM_texture')
    elif tex('ORM_texture') and not out['roughTex']: out['ormTex'] = tex('ORM_texture')
    out['normalTex'] = tex('normalmap_texture')
    b = g('bump_factor')
    if b is not None: out['normalStrength'] = float(b)
    if g('enable_opacity'):
        o = g('opacity_constant')
        if o is not None: out['opacity'] = float(o)
        out['opacityTex'] = tex('opacity_texture')
    if g('enable_emission'):
        e = g('emissive_color'); ei = g('emissive_intensity')
        if e is not None and (ei or 1) > 0: out['emissive'] = lin(e)
    s = g('texture_scale')
    if s is not None: out['scale'] = [float(s[0]), float(s[1])]
    o = g('texture_translate')
    if o is not None: out['offset'] = [float(o[0]), float(o[1])]
    rr = g('texture_rotate')
    if rr is not None: out['rot'] = float(rr)
    # Glass-like OmniGlass
    if 'glass_color' in names or (sh.GetPrim().GetAttribute('info:mdl:sourceAsset') and 'Glass' in str(sh.GetPrim().GetAttribute('info:mdl:sourceAsset').Get())):
        gc = g('glass_color')
        out['color'] = lin(gc) if gc is not None else [0.9, 0.95, 0.95]
        out['rough'] = float(g('frosting_roughness') or 0.05); out['metal'] = 0.0; out['opacity'] = 0.25; out['glass'] = True
    return out

# ---------------------------------------------------------------- geometry
def face_prims(mesh_prim):
    """(face index array or None, bound material) per GeomSubset (or whole mesh)."""
    mesh = UsdGeom.Mesh(mesh_prim)
    subs = UsdGeom.Subset.GetGeomSubsets(UsdGeom.Imageable(mesh_prim))
    whole = UsdShade.MaterialBindingAPI(mesh_prim).ComputeBoundMaterial()[0]
    res = []
    used = set()
    for s in subs:
        if s.GetElementTypeAttr().Get() != 'face': continue
        idx = np.array(s.GetIndicesAttr().Get() or [], dtype=np.int64)
        m = UsdShade.MaterialBindingAPI(s.GetPrim()).ComputeBoundMaterial()[0] or whole
        res.append((idx, m)); used.update(idx.tolist())
    return res, whole, used

def primvar(mesh_prim, names):
    api = UsdGeom.PrimvarsAPI(mesh_prim)
    for n in names:
        pv = api.GetPrimvar(n)
        if pv and pv.HasValue():
            v = pv.ComputeFlattened()
            if v is not None and len(v): return np.array(v, dtype=np.float64), pv.GetInterpolation()
    return None, None

meshes = []  # dicts: pos (N,3), nrm (N,3), uv (N,2) or None, mat
for prim in stage.Traverse(Usd.TraverseInstanceProxies(Usd.PrimDefaultPredicate)):
    if not prim.IsA(UsdGeom.Mesh): continue
    path = str(prim.GetPath())
    if any(s in path for s in skips): continue
    img = UsdGeom.Imageable(prim)
    if img.ComputeVisibility() == UsdGeom.Tokens.invisible: continue
    if img.ComputePurpose() in (UsdGeom.Tokens.guide, UsdGeom.Tokens.proxy): continue
    mesh = UsdGeom.Mesh(prim)
    pts = mesh.GetPointsAttr().Get()
    cnt = mesh.GetFaceVertexCountsAttr().Get(); idx = mesh.GetFaceVertexIndicesAttr().Get()
    if not pts or not cnt or not idx: continue
    pts = np.array(pts, dtype=np.float64); cnt = np.array(cnt, dtype=np.int64); idx = np.array(idx, dtype=np.int64)
    M = np.array(xc.GetLocalToWorldTransform(prim), dtype=np.float64)  # row-vector convention
    wp = np.c_[pts, np.ones(len(pts))] @ M
    wp = wp[:, :3]
    flip = np.linalg.det(M[:3, :3]) < 0
    nrm, ninterp = None, None
    if mesh.GetNormalsAttr().HasValue():
        nrm = np.array(mesh.GetNormalsAttr().Get(), dtype=np.float64); ninterp = mesh.GetNormalsInterpolation()
    else:
        nrm, ninterp = primvar(prim, ['normals'])
    uv, uinterp = primvar(prim, ['st', 'st0', 'UVMap', 'uv', 'map1', 'st_0'])
    # corner -> face index, corner position in face
    face_of_corner = np.repeat(np.arange(len(cnt)), cnt)
    starts = np.r_[0, np.cumsum(cnt)[:-1]]
    # fan triangulation: corner ids (into the corner arrays)
    tris = []
    for k in range(1, cnt.max() - 1):
        sel = cnt > k + 1
        s = starts[sel]
        tris.append(np.c_[s, s + k, s + k + 1])
    tris = np.concatenate(tris) if tris else np.zeros((0, 3), np.int64)
    tri_face = face_of_corner[tris[:, 0]]
    if flip ^ (mesh.GetOrientationAttr().Get() == UsdGeom.Tokens.leftHanded): tris = tris[:, [0, 2, 1]]

    def per_corner(arr, interp, n_pts):
        if arr is None: return None
        if interp in ('faceVarying',) and len(arr) == len(idx): return arr
        if interp in ('vertex', 'varying') and len(arr) == n_pts: return arr[idx]
        if interp == 'uniform' and len(arr) == len(cnt): return arr[face_of_corner]
        if interp == 'constant': return np.repeat(arr[:1], len(idx), 0)
        if len(arr) == len(idx): return arr
        if len(arr) == n_pts: return arr[idx]
        return None
    cpos = wp[idx]
    cn = per_corner(nrm, ninterp, len(pts))
    if cn is not None:
        cn = cn @ np.linalg.inv(M[:3, :3]).T  # row vectors: p' = p R, so n' = n inv(R)^T
    cuv = per_corner(uv, uinterp, len(pts))
    subs, whole, used = face_prims(prim)
    groups = [(np.isin(tri_face, s), m) for s, m in subs]
    rest = ~np.isin(tri_face, np.array(sorted(used), dtype=np.int64)) if used else np.ones(len(tris), bool)
    if rest.any(): groups.append((rest, whole))
    for sel, m in groups:
        t = tris[sel]
        if not len(t): continue
        flat = t.reshape(-1)
        meshes.append({'pos': cpos[flat], 'nrm': None if cn is None else cn[flat], 'uv': None if cuv is None else cuv[flat], 'mat': m, 'path': path})

if not meshes: sys.exit('no meshes')

# ---------------------------------------------------------------- normals / axes / units
def face_normals(p):
    a, b, c = p[0::3], p[1::3], p[2::3]
    n = np.cross(b - a, c - a)
    l = np.linalg.norm(n, axis=1, keepdims=True); l[l == 0] = 1
    return np.repeat(n / l, 3, 0)

yaw = math.radians(args.yaw)
cy, sy = math.cos(yaw), math.sin(yaw)
def to_y_up(v):
    v = v.copy()
    if zup: v = np.c_[v[:, 0], v[:, 2], -v[:, 1]]
    if args.rotx:
        a = math.radians(args.rotx); yy, zz = v[:, 1].copy(), v[:, 2].copy()
        v[:, 1] = math.cos(a) * yy - math.sin(a) * zz; v[:, 2] = math.sin(a) * yy + math.cos(a) * zz
    x, z = v[:, 0].copy(), v[:, 2].copy()
    v[:, 0] = cy * x + sy * z; v[:, 2] = -sy * x + cy * z
    return v
for m in meshes:
    m['pos'] = to_y_up(m['pos'] * mpu)
    if m['nrm'] is not None:
        # authored normals (already in world space) are kept only when they agree with the triangles;
        # otherwise flat normals from the triangles.
        n = to_y_up(m['nrm']); l = np.linalg.norm(n, axis=1, keepdims=True); l[l == 0] = 1; n = n / l
        fn = face_normals(m['pos'])
        agree = (np.sum(n * fn, 1) > -0.2).mean()
        m['nrm'] = n if agree > 0.8 else None
    if m['nrm'] is None: m['nrm'] = face_normals(m['pos'])

allp = np.concatenate([m['pos'] for m in meshes])
lo, hi = allp.min(0), allp.max(0)
centre = np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])
for m in meshes: m['pos'] = m['pos'] - centre
size = (hi - lo).tolist()

# ---------------------------------------------------------------- textures
img_cache = {}
udim_layout = (1, 1)
def load_img(p, mode=None):
    key = (p, mode)
    if key in img_cache: return img_cache[key]
    if p.startswith('UDIM:'):
        tiles = udim_tiles(p)
        cols, rows = udim_layout[0], udim_layout[1]
        ts = max(64, args.maxtex // max(cols, rows))
        first = Image.open(next(iter(tiles.values())))
        atlas = Image.new(mode or first.mode, (ts * cols, ts * rows), (128, 128, 255) if (mode or first.mode) == 'RGB' else 128)
        for (c, r), f in tiles.items():
            if c >= cols or r >= rows: continue
            t = Image.open(f)
            if t.mode in ('I;16', 'I;16B', 'I'): t = t.point(lambda x: x * (1 / 256)).convert('L')
            t = t.convert(mode or first.mode).resize((ts, ts), Image.LANCZOS)
            atlas.paste(t, (c * ts, (rows - 1 - r) * ts))
        img_cache[key] = atlas
        return atlas
    im = Image.open(p)
    if im.mode in ('I;16', 'I;16B', 'I'): im = im.point(lambda x: x * (1 / 256)).convert('L')
    if mode: im = im.convert(mode)
    s = args.maxtex
    if max(im.size) > s:
        r = s / max(im.size); im = im.resize((max(1, round(im.size[0] * r)), max(1, round(im.size[1] * r))), Image.LANCZOS)
    img_cache[key] = im
    return im

images, textures = [], []
def add_image(im, fmt='PNG'):
    b = io.BytesIO()
    if fmt == 'JPEG': im.convert('RGB').save(b, 'JPEG', quality=92)
    else: im.save(b, 'PNG', optimize=False)
    images.append((b.getvalue(), 'image/jpeg' if fmt == 'JPEG' else 'image/png'))
    textures.append({'source': len(images) - 1, 'sampler': 0})
    return len(textures) - 1

gl_mats, mat_index = [], {}
def gl_material(m):
    key = str(m.GetPath()) if m else '_default'
    if key in mat_index: return mat_index[key]
    s = mat_spec(m)
    global udim_layout
    ud = [v for v in (s['colorTex'], s['normalTex'], s['roughTex'], s['metalTex'], s['ormTex']) if v and v.startswith('UDIM:')]
    if ud:
        keys = udim_tiles(ud[0]).keys()
        udim_layout = (max(c for c, _ in keys) + 1, max(r for _, r in keys) + 1)
        s['udim'] = udim_layout
    pbr = {}
    col = s['color']
    if s['tint']: col = [a * b for a, b in zip(col, s['tint'])] if not s['colorTex'] else s['tint']
    alpha = s['opacity']
    pbr['baseColorFactor'] = [*(float(min(1, max(0, c))) for c in col), float(alpha)]
    if s['colorTex']:
        im = load_img(s['colorTex'], 'RGB')
        if s['opacityTex']:
            a = load_img(s['opacityTex'], 'L').resize(im.size)
            im = im.copy(); im.putalpha(a)
            pbr['baseColorTexture'] = {'index': add_image(im)}
        else:
            pbr['baseColorTexture'] = {'index': add_image(im, 'JPEG')}
        if not s['tint']: pbr['baseColorFactor'] = [1, 1, 1, float(alpha)]
    pbr['roughnessFactor'] = float(s['rough'])
    pbr['metallicFactor'] = float(s['metal'])
    occ = None
    if s['ormTex']:
        orm = load_img(s['ormTex'], 'RGB')
        pbr['metallicRoughnessTexture'] = {'index': add_image(orm)}
        pbr['roughnessFactor'] = 1.0; pbr['metallicFactor'] = 1.0
        occ = pbr['metallicRoughnessTexture']['index']
    elif s['roughTex'] or s['metalTex']:
        base = None
        r = load_img(s['roughTex'], 'L') if s['roughTex'] else None
        mt = load_img(s['metalTex'], 'L') if s['metalTex'] else None
        sz = (r or mt).size
        if r is not None and s['roughInfl'] < 1:
            r = Image.blend(Image.new('L', sz, int(s['rough'] * 255)), r, s['roughInfl'])
        R = Image.new('L', sz, 255)
        G = r.resize(sz) if r is not None else Image.new('L', sz, int(s['rough'] * 255))
        B = mt.resize(sz) if mt is not None else Image.new('L', sz, int(s['metal'] * 255))
        pbr['metallicRoughnessTexture'] = {'index': add_image(Image.merge('RGB', (R, G, B)))}
        pbr['roughnessFactor'] = 1.0; pbr['metallicFactor'] = 1.0
    g = {'name': s['name'], 'pbrMetallicRoughness': pbr, 'doubleSided': bool(s.get('glass') or alpha < 1)}
    if occ is not None: g['occlusionTexture'] = {'index': occ}
    if s['normalTex']:
        g['normalTexture'] = {'index': add_image(load_img(s['normalTex'], 'RGB')), 'scale': float(s['normalStrength'])}
    if alpha < 0.999 or s['opacityTex']:
        g['alphaMode'] = 'BLEND' if alpha < 0.999 else 'MASK'
    if s['emissive']: g['emissiveFactor'] = [float(min(1, c)) for c in s['emissive']]
    gl_mats.append(g)
    mat_index[key] = (len(gl_mats) - 1, s)
    return mat_index[key]

# ---------------------------------------------------------------- write glb
bin_chunks, views, accessors = [], [], []
def push(arr, target, comp, typ, minmax=False):
    data = arr.tobytes()
    off = sum(len(c) for c in bin_chunks)
    pad = (-len(data)) % 4
    bin_chunks.append(data + b'\0' * pad)
    views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data), 'target': target})
    acc = {'bufferView': len(views) - 1, 'componentType': comp, 'count': len(arr), 'type': typ}
    if minmax: acc['min'] = arr.min(0).tolist(); acc['max'] = arr.max(0).tolist()
    accessors.append(acc)
    return len(accessors) - 1

# merge by material
by_mat = {}
for m in meshes:
    mi, spec = gl_material(m['mat'])
    by_mat.setdefault(mi, []).append((m, spec))
prims = []
for mi, lst in by_mat.items():
    pos = np.concatenate([m['pos'] for m, _ in lst]).astype(np.float32)
    nrm = np.concatenate([m['nrm'] for m, _ in lst]).astype(np.float32)
    has_uv = any(m['uv'] is not None for m, _ in lst)
    p = {'attributes': {'POSITION': push(pos, 34962, 5126, 'VEC3', True), 'NORMAL': push(nrm, 34962, 5126, 'VEC3')}, 'material': mi}
    if has_uv:
        uvs = []
        for m, spec in lst:
            uv = m['uv'] if m['uv'] is not None else np.zeros((len(m['pos']), 2))
            uv = uv[:, :2] * np.array(spec['scale']) + np.array(spec['offset'])
            if spec.get('udim'): uv = uv / np.array(spec['udim'], dtype=np.float64)
            uvs.append(np.c_[uv[:, 0], 1 - uv[:, 1]])
        p['attributes']['TEXCOORD_0'] = push(np.concatenate(uvs).astype(np.float32), 34962, 5126, 'VEC2')
    p['indices'] = push(np.arange(len(pos), dtype=np.uint32), 34963, 5125, 'SCALAR')
    prims.append(p)

for data, mime in images:
    off = sum(len(c) for c in bin_chunks)
    pad = (-len(data)) % 4
    bin_chunks.append(data + b'\0' * pad)
    views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data)})
gltf = {
    'asset': {'version': '2.0', 'generator': 'usd2glb (VentaIQ)', 'copyright': 'NVIDIA Omniverse Residential Assets Pack - see NOTICE'},
    'scene': 0, 'scenes': [{'nodes': [0]}],
    'nodes': [{'mesh': 0, 'name': os.path.splitext(os.path.basename(args.src))[0]}],
    'meshes': [{'primitives': prims}],
    'materials': [m for m in gl_mats],
    'buffers': [{'byteLength': sum(len(c) for c in bin_chunks)}],
    'bufferViews': views, 'accessors': accessors,
}
first_img_view = len(views) - len(images)
if images:
    gltf['images'] = [{'bufferView': first_img_view + i, 'mimeType': mime} for i, (_, mime) in enumerate(images)]
    gltf['textures'] = textures
    gltf['samplers'] = [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}]
js = json.dumps(gltf, separators=(',', ':')).encode()
js += b' ' * ((-len(js)) % 4)
binb = b''.join(bin_chunks)
with open(args.dst, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb)))
    f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack('<II', len(binb), 0x004E4942)); f.write(binb)
tri = sum(len(m['pos']) for m in meshes) // 3
print(json.dumps({'size': [round(x, 3) for x in size], 'tris': tri, 'materials': len(gl_mats), 'images': len(images), 'zup': zup, 'mpu': mpu}))
