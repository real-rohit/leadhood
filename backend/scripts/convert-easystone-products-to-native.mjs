#!/usr/bin/env node
/**
 * convert-easystone-products-to-native.mjs
 * ---------------------------------------------------------------------------
 * After the EasyStone product sync is switched off, the lots it synced stay as
 * source = 'external_mirror': photos/videos are read-only and the products page
 * treats them as "managed at the source". This turns them into normal VentaIQ
 * products (source = 'local'):
 *   - each mirrored photo/video already copied to our storage gets a
 *     product_media row (url + storage key), exactly like a manual upload, so it
 *     can be removed / made cover from the app;
 *   - its product_media_mirrors rows are dropped (the files themselves stay);
 *   - external_id is kept, so lookups by EasyStone lot id still work.
 * Media that never got copied keeps its EasyStone URL (shown like a pasted link).
 * Products with no category get one from EasyStone's category_name (matched to an
 * existing category by name ignoring case/spaces or by alias, else created).
 *
 * Only touches orgs whose External Product API is switched OFF, and only live
 * (not deleted) products. Undo data is stored on each product in
 * metadata.easystoneConversion; --undo puts everything back.
 *
 * USAGE (from backend/, or /app in the prod container):
 *   node scripts/convert-easystone-products-to-native.mjs                 # dry run
 *   node scripts/convert-easystone-products-to-native.mjs --execute
 *   node scripts/convert-easystone-products-to-native.mjs --undo --execute
 *   node scripts/convert-easystone-products-to-native.mjs --categories-only [--execute]
 *     (fill categories on products converted by an earlier version of this script)
 *   add --org <uuid> to limit to one org
 */
import postgres from 'postgres';

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const getVal = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const EXECUTE = hasFlag('--execute');
const UNDO = hasFlag('--undo');
const CATEGORIES_ONLY = hasFlag('--categories-only');
const ORG = getVal('--org', null);
const DB_URL = process.env.DATABASE_URL;

if (!DB_URL) {
  console.error('DATABASE_URL not set');
  process.exit(1);
}

const sql = postgres(DB_URL, { max: 2, onnotice: () => {} });

const MIME_BY_EXT = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
};

function mimeOf(key) {
  const ext = (key.split('.').pop() || '').toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

async function eligibleOrgs() {
  const orgs = await sql`
    SELECT id, slug AS name,
           coalesce((settings->'externalIntegrations'->'productApi'->>'enabled')::boolean, false) AS sync_on
    FROM organizations
    WHERE ${ORG ? sql`id = ${ORG}` : sql`true`}`;
  const out = [];
  for (const o of orgs) {
    if (o.sync_on) {
      console.log(`skip org ${o.name} (${o.id}): External Product API is still ON — switch it off first`);
      continue;
    }
    out.push(o);
  }
  return out;
}

const CATEGORY_MARK = 'Created from EasyStone category (product conversion)';

// Same matching as catalog-sync resolveCategoryId / normalizeCategoryKey.
const categoryKey = (name) => (name || '').toLowerCase().replace(/\s+/g, ' ').trim();

async function categoryResolver(org) {
  const cats = await sql`
    SELECT id, name, aliases
    FROM product_categories
    WHERE organization_id = ${org.id} AND deleted_at IS NULL`;
  const byKey = new Map();
  for (const c of cats) {
    byKey.set(categoryKey(c.name), c.id);
    for (const a of c.aliases || []) if (!byKey.has(a)) byKey.set(a, c.id);
  }
  const toCreate = new Set();
  return {
    toCreate,
    /** Existing category id, a pending key (dry run / not yet created), or null. */
    lookup(name) {
      const key = categoryKey(name);
      if (!key) return null;
      if (byKey.has(key)) return byKey.get(key);
      toCreate.add(key);
      return { pending: key, name: name.replace(/\s+/g, ' ').trim() };
    },
    async create(tx, pending) {
      if (byKey.has(pending.key)) return byKey.get(pending.key);
      const slug =
        pending.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 200) || 'category';
      const [row] = await tx`
        INSERT INTO product_categories (organization_id, name, slug, description)
        VALUES (${org.id}, ${pending.name.slice(0, 255)},
                ${`${slug}-${Math.random().toString(36).slice(2, 7)}`}, ${CATEGORY_MARK})
        RETURNING id`;
      byKey.set(pending.key, row.id);
      return row.id;
    },
  };
}

async function convert(org) {
  const rows = await sql`
    SELECT id, name, images, videos, metadata, category_id
    FROM products
    WHERE organization_id = ${org.id}
      AND source = 'external_mirror'
      AND deleted_at IS NULL`;
  if (!rows.length) return;
  const categories = await categoryResolver(org);
  let categorised = 0;
  let noCategory = 0;

  const mirrors = await sql`
    SELECT m.*
    FROM product_media_mirrors m
    WHERE m.organization_id = ${org.id}
      AND m.product_id = ANY(${rows.map((r) => r.id)})`;
  const mirrorsByProduct = new Map();
  for (const m of mirrors) {
    const list = mirrorsByProduct.get(m.product_id) || [];
    list.push(m);
    mirrorsByProduct.set(m.product_id, list);
  }

  let linked = 0;
  let externalLeft = 0;
  for (const p of rows) {
    const list = mirrorsByProduct.get(p.id) || [];
    const done = list.filter((m) => m.status === 'done');
    const urls = [...(p.images || []), ...(p.videos || [])];
    // Our copy's public URL ends with its storage key.
    const media = [];
    for (const url of urls) {
      const m = done.find((d) => url.endsWith(d.storage_key));
      if (m) media.push({ url, m });
      else externalLeft += 1;
    }
    linked += media.length;
    let category = null;
    if (!p.category_id) {
      const found = categories.lookup(p.metadata?.category_name);
      if (found) categorised += 1;
      else noCategory += 1;
      category = found && typeof found === 'object' ? { key: found.pending, name: found.name } : found;
    }
    if (!EXECUTE) continue;

    await sql.begin(async (tx) => {
      const categoryId =
        category && typeof category === 'object' ? await categories.create(tx, category) : category;
      const inserted = [];
      for (const { url, m } of media) {
        const [row] = await tx`
          INSERT INTO product_media (organization_id, product_id, url, key, file_name, mime_type, file_size)
          VALUES (${org.id}, ${p.id}, ${url}, ${m.storage_key},
                  ${m.storage_key.split('/').pop()}, ${mimeOf(m.storage_key)}, ${m.size_bytes ?? null})
          RETURNING id`;
        inserted.push(row.id);
      }
      await tx`DELETE FROM product_media_mirrors WHERE product_id = ${p.id}`;
      const undo = {
        at: new Date().toISOString(),
        insertedMediaIds: inserted,
        categorySet: !!categoryId,
        mirrors: list.map((m) => ({
          id: m.id,
          sourceUrl: m.source_url,
          storageKey: m.storage_key,
          status: m.status,
          sizeBytes: m.size_bytes,
          attempts: m.attempts,
          error: m.error,
          createdAt: m.created_at,
          updatedAt: m.updated_at,
        })),
      };
      await tx`
        UPDATE products
        SET source = 'local',
            category_id = coalesce(category_id, ${categoryId ?? null}),
            metadata = coalesce(metadata, '{}'::jsonb) || ${tx.json({ easystoneConversion: undo })},
            updated_at = now()
        WHERE id = ${p.id}`;
    });
  }

  console.log(
    `${EXECUTE ? 'converted' : 'would convert'} org ${org.name} (${org.id}): ${rows.length} products, ` +
      `${linked} photos/videos linked as uploads, ${externalLeft} still on EasyStone URLs, ` +
      `${categorised} given a category (${categories.toCreate.size} new categories), ` +
      `${noCategory} with no EasyStone category`,
  );
}

/** Products converted before category filling existed: give them a category now. */
async function fillCategories(org) {
  const rows = await sql`
    SELECT id, metadata
    FROM products
    WHERE organization_id = ${org.id}
      AND source = 'local'
      AND category_id IS NULL
      AND deleted_at IS NULL
      AND metadata ? 'easystoneConversion'`;
  if (!rows.length) return;
  const categories = await categoryResolver(org);
  let categorised = 0;
  for (const p of rows) {
    const found = categories.lookup(p.metadata?.category_name);
    if (!found) continue;
    categorised += 1;
    if (!EXECUTE) continue;
    await sql.begin(async (tx) => {
      const categoryId =
        typeof found === 'object' ? await categories.create(tx, { key: found.pending, name: found.name }) : found;
      await tx`
        UPDATE products
        SET category_id = ${categoryId},
            metadata = jsonb_set(metadata, '{easystoneConversion,categorySet}', 'true'),
            updated_at = now()
        WHERE id = ${p.id} AND category_id IS NULL`;
    });
  }
  console.log(
    `${EXECUTE ? 'categorised' : 'would categorise'} org ${org.name} (${org.id}): ` +
      `${categorised} of ${rows.length} uncategorised products ` +
      `(${categories.toCreate.size} new categories), ${rows.length - categorised} with no EasyStone category`,
  );
}

async function undo(org) {
  const rows = await sql`
    SELECT id, metadata
    FROM products
    WHERE organization_id = ${org.id}
      AND source = 'local'
      AND metadata ? 'easystoneConversion'`;
  if (!rows.length) return;
  console.log(`${EXECUTE ? 'restoring' : 'would restore'} org ${org.name} (${org.id}): ${rows.length} products`);
  if (!EXECUTE) return;

  for (const p of rows) {
    const u = p.metadata.easystoneConversion;
    await sql.begin(async (tx) => {
      if (u.insertedMediaIds?.length) {
        await tx`DELETE FROM product_media WHERE id = ANY(${u.insertedMediaIds})`;
      }
      for (const m of u.mirrors || []) {
        await tx`
          INSERT INTO product_media_mirrors
            (id, organization_id, product_id, source_url, storage_key, status, size_bytes, attempts, error, created_at, updated_at)
          VALUES (${m.id}, ${org.id}, ${p.id}, ${m.sourceUrl}, ${m.storageKey}, ${m.status},
                  ${m.sizeBytes ?? null}, ${m.attempts ?? 0}, ${m.error ?? null}, ${m.createdAt}, ${m.updatedAt})
          ON CONFLICT DO NOTHING`;
      }
      await tx`
        UPDATE products
        SET source = 'external_mirror',
            category_id = CASE WHEN ${!!u.categorySet} THEN NULL ELSE category_id END,
            metadata = metadata - 'easystoneConversion',
            updated_at = now()
        WHERE id = ${p.id}`;
    });
  }
  // Categories this script created that nothing uses any more.
  await sql`
    UPDATE product_categories c
    SET deleted_at = now(), updated_at = now()
    WHERE c.organization_id = ${org.id}
      AND c.description = ${CATEGORY_MARK}
      AND c.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL)`;
}

try {
  const mode = UNDO ? 'UNDO' : CATEGORIES_ONLY ? 'CATEGORIES' : 'CONVERT';
  console.log(`${mode} — ${EXECUTE ? 'EXECUTE' : 'dry run (add --execute to apply)'}`);
  for (const org of await eligibleOrgs()) {
    if (UNDO) await undo(org);
    else if (CATEGORIES_ONLY) await fillCategories(org);
    else await convert(org);
  }
} finally {
  await sql.end();
}
