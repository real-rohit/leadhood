#!/usr/bin/env node
// One-off (owner decision 16): scrub phone numbers / e-mail addresses out of the memory items that
// migration 0266 backfilled from assistant_memories.facts (the service scrubs new writes only).
//
//   node --env-file=backend/.env scripts/dev/scrub-memory-items.mjs            # dry run: prints what would change
//   node --env-file=backend/.env scripts/dev/scrub-memory-items.mjs --apply    # backs up to assistant_memory_items_backup_<day>, then writes
//
// Written but NOT run; the owner decides when. Undo: restore text/source_ref from the backup table by id.
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, '../../backend/package.json'));
const postgres = require('postgres');

const url = process.env.DATABASE_URL || '';
if (!url) throw new Error('DATABASE_URL is not set');
const apply = process.argv.includes('--apply');

// Same rules as backend/src/modules/assistant/assistant-memory.util.ts#scrubContact.
const PHONE_RE = /(?<![\w@.])\+?(?:[\s().-]*\d){8,}(?![\w@])/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const scrub = (text) =>
  String(text || '')
    .replace(EMAIL_RE, '[email removed]')
    .replace(PHONE_RE, (m) => (m.replace(/\D/g, '').length >= 8 ? '[number removed]' : m));

const sql = postgres(url, { max: 1 });
const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const backup = `assistant_memory_items_backup_${day}`;

try {
  const rows = await sql`
    SELECT id, organization_id, user_id, text, source_ref
    FROM assistant_memory_items
    WHERE deleted_at IS NULL
      AND (text ~ '(\\+?[\\s().-]*\\d){8,}' OR text ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}'
           OR coalesce(source_ref ->> 'excerpt', '') ~ '(\\+?[\\s().-]*\\d){8,}'
           OR coalesce(source_ref ->> 'excerpt', '') ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}')
  `;
  const changes = [];
  for (const r of rows) {
    const text = scrub(r.text);
    const ref = { ...(r.source_ref || {}) };
    if (typeof ref.excerpt === 'string') ref.excerpt = scrub(ref.excerpt);
    if (text !== r.text || JSON.stringify(ref) !== JSON.stringify(r.source_ref || {})) changes.push({ id: r.id, org: r.organization_id, user: r.user_id, before: r.text, text, ref });
  }
  console.log(`${rows.length} candidate rows, ${changes.length} would change${apply ? '' : ' (dry run; pass --apply to write)'}`);
  for (const c of changes.slice(0, 50)) console.log(`- ${c.id}: "${c.before}" → "${c.text}"`);
  if (changes.length > 50) console.log(`… ${changes.length - 50} more`);
  if (apply && changes.length) {
    await sql.unsafe(`CREATE TABLE IF NOT EXISTS ${backup} AS SELECT * FROM assistant_memory_items WHERE false`);
    const ids = changes.map((c) => c.id);
    await sql.unsafe(`INSERT INTO ${backup} SELECT * FROM assistant_memory_items WHERE id = ANY($1::uuid[])`, [ids]);
    for (const c of changes) {
      // Keep the unique (org, user, md5(lower(text))) index happy: a collision soft-deletes the duplicate.
      const dup = await sql`
        SELECT id FROM assistant_memory_items
        WHERE organization_id = ${c.org} AND user_id = ${c.user} AND deleted_at IS NULL AND lower(text) = lower(${c.text}) AND id <> ${c.id}
        LIMIT 1`;
      if (dup.length) {
        await sql`UPDATE assistant_memory_items SET deleted_at = now(), updated_at = now() WHERE id = ${c.id}`;
        continue;
      }
      await sql`UPDATE assistant_memory_items SET text = ${c.text}, source_ref = ${sql.json(c.ref)}, updated_at = now() WHERE id = ${c.id}`;
    }
    console.log(`Done. Backup: ${backup} (${changes.length} rows).`);
  }
} finally {
  await sql.end();
}
