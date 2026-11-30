// Uploads the film deliverables (output/) to the public R2 bucket and records them in
// output/MANIFEST.json, so the large files live in object storage instead of git.
//
//   node marketing/launch-video/render/publish.mjs            # upload + write manifest
//   node marketing/launch-video/render/publish.mjs --dry-run  # show what would be uploaded
//
// Credentials come from the environment, or from backend/.env when a variable is not set:
//   S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION (default "auto"),
//   S3_PRODUCTS_BUCKET_NAME and S3_PRODUCTS_PUBLIC_BASE_URL (the public bucket and its domain).
//
// Keys are content-addressed (marketing/launch-video/<sha256 prefix>/<path>), so a re-render
// never overwrites the files an older manifest points to, and links can be cached forever.
// The marketing/ prefix is outside every retention sweep (those only touch chat prefixes and
// inactive product media).
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILM = path.resolve(HERE, '..');
const ROOT = path.resolve(FILM, '../..');
const OUT = path.join(FILM, 'output');
const MANIFEST = path.join(OUT, 'MANIFEST.json');
const PREFIX = 'marketing/launch-video';
const dryRun = process.argv.includes('--dry-run');

const TYPES = { '.mp4': 'video/mp4', '.flac': 'audio/flac', '.wav': 'audio/wav' };

function loadBackendEnv() {
  const file = path.join(ROOT, 'backend/.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

async function listFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(full)));
    else if (TYPES[path.extname(entry.name)]) files.push(full);
  }
  return files.sort();
}

loadBackendEnv();
const env = (name) => process.env[name]?.trim() || '';
const bucket = env('S3_PRODUCTS_BUCKET_NAME');
const publicBase = env('S3_PRODUCTS_PUBLIC_BASE_URL').replace(/\/+$/, '');
const missing = ['S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PRODUCTS_BUCKET_NAME', 'S3_PRODUCTS_PUBLIC_BASE_URL']
  .filter((name) => !env(name));
if (missing.length && !dryRun) {
  console.error(`Missing ${missing.join(', ')}. Set them, or add them to backend/.env.`);
  process.exit(1);
}

const files = await listFiles(OUT);
if (!files.length) {
  console.error(`No deliverables in ${path.relative(ROOT, OUT)}. Render the film first (see README).`);
  process.exit(1);
}

let client;
let PutObjectCommand;
let HeadObjectCommand;
if (!dryRun) {
  const require = createRequire(path.join(ROOT, 'backend/package.json'));
  const sdk = require('@aws-sdk/client-s3');
  ({ PutObjectCommand, HeadObjectCommand } = sdk);
  client = new sdk.S3Client({
    endpoint: env('S3_ENDPOINT'),
    region: env('S3_REGION') || 'auto',
    forcePathStyle: env('S3_FORCE_PATH_STYLE') === 'true',
    credentials: { accessKeyId: env('S3_ACCESS_KEY_ID'), secretAccessKey: env('S3_SECRET_ACCESS_KEY') },
  });
}

const entries = [];
for (const file of files) {
  const body = await readFile(file);
  const sha256 = createHash('sha256').update(body).digest('hex');
  const rel = path.relative(OUT, file).split(path.sep).join('/');
  const key = `${PREFIX}/${sha256.slice(0, 16)}/${rel}`;
  const entry = { file: rel, bytes: (await stat(file)).size, sha256, key, url: `${publicBase}/${key}` };
  entries.push(entry);

  const mb = (entry.bytes / 1e6).toFixed(1);
  if (dryRun) {
    console.log(`would upload ${rel} (${mb} MB) → ${key}`);
    continue;
  }
  const exists = await client
    .send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    .then(() => true, () => false);
  if (exists) {
    console.log(`already there  ${rel}`);
    continue;
  }
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: TYPES[path.extname(file)],
      CacheControl: 'public, max-age=31536000, immutable',
    }),
  );
  console.log(`uploaded       ${rel} (${mb} MB)`);
}

if (dryRun) process.exit(0);

// Check every public link answers before the manifest points to it.
for (const entry of entries) {
  const res = await fetch(entry.url, { method: 'HEAD' });
  if (!res.ok) {
    console.error(`${entry.url} answered ${res.status}. Is S3_PRODUCTS_PUBLIC_BASE_URL the bucket's public domain?`);
    process.exit(1);
  }
}

await writeFile(MANIFEST, JSON.stringify({ publishedAt: new Date().toISOString(), files: entries }, null, 2) + '\n');
console.log(`\nwrote ${path.relative(ROOT, MANIFEST)} (${entries.length} files). Commit it; output/*.mp4 and *.flac stay out of git.`);
