# Build REAL_MODELS / REAL_ITEMS TypeScript entries, thumbs.json, public GLB copies and the NOTICE list
# from the conversion logs, catalog_data.py and yaw.json.  usage: python3 gen.py <scratch> <repo-frontend>
import sys, os, json, re, shutil, glob
S, FE = sys.argv[1], sys.argv[2]
sys.path.insert(0, os.path.join(S, 'tools'))
from catalog_data import R
yaw = json.load(open(os.path.join(S, 'tools', 'yaw.json')))
logs = {}
for f in glob.glob(os.path.join(S, 'logs-old', '*.jsonl')) + glob.glob(os.path.join(S, 'log2-*.jsonl')) + [os.path.join(S, 'oldlogs.jsonl')]:
    for l in open(f):
        try: d = json.loads(l)
        except Exception: continue
        if 'size' in d and not d.get('error'): logs[d['model']] = d  # later files win (redo after fixes)
# redo runs must win over the first (bad) runs: re-read current logs last
for f in glob.glob(os.path.join(S, 'log2-*.jsonl')):
    for l in open(f):
        d = json.loads(l)
        if 'size' in d: logs[d['model']] = d
SIMREADY = set(l.strip().split('/')[0] for l in open(os.path.join(S, 'b5.txt')) if l.strip())
kebab = lambda k: re.sub(r'([a-z0-9])([A-Z])', r'\1-\2', k).lower()
pub = os.path.join(FE, 'public', 'vastu-models')
models, items, thumbs, notice, missing = [], [], [], [], []
redo = set(open(os.path.join(S, 'tools', 'redo.txt')).read().split())
current = set()
for f in glob.glob(os.path.join(S, 'log2-*.jsonl')):
    for l in open(f): current.add(json.loads(l)['model'])
done_raw = {os.path.basename(f)[:-8] for f in glob.glob(os.path.join(S, 'raw2', '*.raw.glb'))}
for raw, e in R.items():
    glb = os.path.join(S, 'final2', raw + '.glb')
    if raw not in logs or not os.path.exists(glb) or (raw in redo and raw not in current):
        missing.append(raw); continue
    # the compressed file must be newer than its raw conversion (autofinish may still be working on it)
    rawf = os.path.join(S, 'raw2', raw + '.raw.glb')
    if os.path.exists(rawf) and os.path.getmtime(rawf) > os.path.getmtime(glb): missing.append(raw + ' (compressing)'); continue
    if os.path.getsize(glb) > 2_000_000: missing.append(raw + ' (too big)'); continue
    x, y, z = logs[raw]['size']
    yw = yaw.get(raw, 0)
    w, d = (z, x) if abs(yw) % 180 == 90 else (x, z)
    file = kebab(e['key']) + '.glb'
    shutil.copyfile(glb, os.path.join(pub, file))
    src = logs[raw]['entry']
    pack = ", pack: 'simready'" if raw in SIMREADY else ''
    models.append(f"  {e['key']}: {{ file: '{file}', w: {w:.3f}, h: {y:.3f}, d: {d:.3f}, yaw: {yw}, src: '{src}'{pack}, rooms: {json.dumps(e['rooms'])} }},".replace('"', "'"))
    wall = f", wall: true, lift: {e['lift']}" if e['lift'] is not None else ''
    items.append(f"  {{ model: '{e['key']}', name: {json.dumps(e['name'])}, category: '{e['cat']}', kind: '{e['kind']}'{wall}, tags: {json.dumps(e['tags'])} }},".replace('"', "'") if "'" not in e['name'] else
                 f"  {{ model: '{e['key']}', name: {json.dumps(e['name'])}, category: '{e['cat']}', kind: '{e['kind']}'{wall}, tags: {json.dumps(e['tags'])} }},")
    thumbs.append({'id': 'nv-' + e['key'], 'file': 'pub/' + file, 'yaw': yw, 'wall': e['lift'] is not None})
    notice.append((file, os.path.getsize(glb), ('SimReady ' if raw in SIMREADY else '') + src))
open(os.path.join(S, 'gen-models.ts.txt'), 'w').write('\n'.join(models) + '\n')
open(os.path.join(S, 'gen-items.ts.txt'), 'w').write('\n'.join(items) + '\n')
json.dump(thumbs, open(os.path.join(S, 'gen-thumbs.json'), 'w'))
json.dump(notice, open(os.path.join(S, 'gen-notice.json'), 'w'))
print(len(models), 'models;', 'missing:', missing)
