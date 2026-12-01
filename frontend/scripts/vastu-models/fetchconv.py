# Fetch one NVIDIA Residential model (its USD + every file it depends on) from the remote zip, convert it to GLB,
# delete the raw files. Keeps one HTTP zip handle open for the whole run.
# usage: venv/bin/python -I fetchconv.py <workdir> <outdir> <entry.usd>[=<opts>] ...
#   opts are extra usd2glb args joined by '|', e.g. Furniture/Sofas/Arnold.usd=--yaw|90
import sys, os, io, zipfile, shutil, subprocess, posixpath, json, urllib.request, time
from pxr import UsdUtils, Sdf

URL = os.environ.get('PACK_URL', 'https://d4i3qtqj3r0z5.cloudfront.net/Residential_NVD%4010012.zip')
ROOT = os.environ.get('PACK_ROOT', 'Assets/ArchVis/Residential/')
# Non-colour textures (normal / roughness / ORM maps) bigger than this are skipped (the model keeps its other maps); saves most of the download.
TEXCAP = float(os.environ.get('TEXCAP_MB', '12')) * 1e6
import re
NON_COLOR = re.compile(r'(^|[_.-])(n|nrm|normal|normals|r|rough|roughness|m|metal|metallic|metalness|orm|ao|occlusion|h|height|disp|displacement|bump|spec|specular|gloss)([_.-]|$)', re.I)
HERE = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable

class HttpFile(io.RawIOBase):
    def __init__(self, url):
        self.url, self.pos = url, 0
        self.size = int(urllib.request.urlopen(urllib.request.Request(url, method='HEAD')).headers['Content-Length'])
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos
    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos
    def readinto(self, b):
        n = min(len(b), self.size - self.pos)
        if n <= 0: return 0
        for attempt in range(4):
            try:
                req = urllib.request.Request(self.url, headers={'Range': f'bytes={self.pos}-{self.pos + n - 1}'})
                data = urllib.request.urlopen(req, timeout=120).read()
                break
            except Exception:
                if attempt == 3: raise
                time.sleep(2)
        b[:len(data)] = data
        self.pos += len(data)
        return len(data)

work, outdir = sys.argv[1], sys.argv[2]
os.makedirs(outdir, exist_ok=True)
z = zipfile.ZipFile(io.BufferedReader(HttpFile(URL), buffer_size=8 << 20))
names = set(z.namelist())
lower = {n.lower(): n for n in names}

def get(entry, cap=False):
    if entry not in names:
        entry = lower.get(entry.lower())
        if not entry: return False
    if cap and z.getinfo(entry).file_size > TEXCAP and NON_COLOR.search(entry.rsplit('/', 1)[-1].rsplit('.', 1)[0][-12:]):
        print('  skip big', entry, round(z.getinfo(entry).file_size / 1e6), 'MB', file=sys.stderr); return True
    dst = os.path.join(work, entry)
    if not os.path.exists(dst): z.extract(entry, work)
    return True

for arg in sys.argv[3:]:
    entry, _, opts = arg.partition('=')
    entry = ROOT + entry
    name = posixpath.splitext(posixpath.basename(entry))[0]
    t0 = time.time()
    if os.path.exists(work): shutil.rmtree(work)
    os.makedirs(work)
    if not get(entry): print(json.dumps({'model': name, 'error': 'missing'})); continue
    local = os.path.join(work, entry)
    missing_prev = None
    for _ in range(6):
        layers, assets, unresolved = UsdUtils.ComputeAllDependencies(local)
        want = []
        for u in unresolved:
            if u.endswith('.mdl') or u.startswith('omniverse:') or u.startswith('http') or 'thumbnail_rigs' in u: continue
            want.append(u)
        if not want or want == missing_prev: break
        missing_prev = want
        for u in want:
            p = u if os.path.isabs(u) else os.path.join(os.path.dirname(local), u)
            rel = os.path.relpath(os.path.normpath(p), work).replace(os.sep, '/')
            if '<UDIM>' in rel:
                import re
                rx = re.compile(re.escape(rel).replace(re.escape('<UDIM>'), r'\d{4}') + '$', re.I)
                for n in [n for n in names if rx.match(n)]: get(n, True)
            elif not get(rel, not rel.lower().endswith(('.usd', '.usda', '.usdc'))): print('  miss', rel, file=sys.stderr)
    raw = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(work) for f in fs)
    dst = os.path.join(outdir, name + '.raw.glb')
    cmd = [PY, '-I', os.path.join(HERE, 'usd2glb.py'), local, dst] + [o for o in opts.split('|') if o]
    r = subprocess.run(cmd, capture_output=True, text=True)
    info = {'model': name, 'entry': entry[len(ROOT):], 'rawMB': round(raw / 1e6, 1), 'sec': round(time.time() - t0)}
    if r.returncode == 0:
        try: info.update(json.loads(r.stdout.strip().splitlines()[-1]))
        except Exception: info['out'] = r.stdout[-300:]
    else:
        info['error'] = r.stderr[-800:]
    print(json.dumps(info), flush=True)
    shutil.rmtree(work)
