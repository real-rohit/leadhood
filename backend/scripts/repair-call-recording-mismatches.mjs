/**
 * Dry-run / apply repair for mismatched call recordings in prod.
 *
 *   node --env-file=.env.host scripts/repair-call-recording-mismatches.mjs
 *   APPLY=1 node --env-file=.env.host scripts/repair-call-recording-mismatches.mjs
 *   ORG_ID=... LIMIT=200 APPLY=1 node ...
 */
import pg from 'pg';

const DATABASE_URL = process.env.DATABASE_URL;
const APPLY = process.env.APPLY === '1' || process.env.APPLY === 'true';
const LIMIT = Math.max(1, Math.min(Number(process.env.LIMIT) || 200, 1000));
const ORG_ID = process.env.ORG_ID || null;

if (!DATABASE_URL) {
  console.error('DATABASE_URL required');
  process.exit(1);
}

function digits(s) {
  return String(s || '').replace(/\D/g, '');
}
function tail10(s) {
  const d = digits(s);
  return d.length > 10 ? d.slice(-10) : d;
}
function looksLikeMobile(s) {
  return /^[6-9]\d{9}$/.test(tail10(s));
}
function phoneFromFileName(name) {
  if (!name) return null;
  const base = String(name).replace(/\.[^.]+$/, '');
  const m = /^call_(\d{8,15})(?:_|$)/i.exec(base);
  if (m?.[1] && looksLikeMobile(m[1])) return tail10(m[1]);
  const matches = String(name).match(/\+?\d[\d\s\-()]{7,}\d/g) || [];
  for (const raw of matches) {
    if (looksLikeMobile(raw)) return tail10(raw);
  }
  return null;
}

const c = new pg.Client({ connectionString: DATABASE_URL });

async function main() {
  await c.connect();
  console.log(`mode=${APPLY ? 'APPLY' : 'DRY-RUN'} limit=${LIMIT}`);

  const notes = await c.query(
    `
    SELECT m.id, m.organization_id, m.conversation_id,
           m.metadata->>'fileName' AS file_name,
           c.customer_phone
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.is_internal = true
      AND m.deleted_at IS NULL
      AND c.deleted_at IS NULL
      AND (m.metadata->>'isCallRecording') = 'true'
      AND ($1::uuid IS NULL OR m.organization_id = $1::uuid)
    ORDER BY m.created_at DESC
    LIMIT $2
  `,
    [ORG_ID, LIMIT * 5],
  );

  let fixed = 0;
  const report = [];

  for (const row of notes.rows) {
    if (fixed >= LIMIT) break;
    const filePhone = phoneFromFileName(row.file_name);
    if (!filePhone) continue;
    if (tail10(row.customer_phone) === filePhone) continue;

    const correct = await c.query(
      `
      SELECT id, customer_phone
      FROM conversations
      WHERE organization_id = $1
        AND deleted_at IS NULL
        AND right(regexp_replace(coalesce(customer_phone, ''), '[^0-9]', '', 'g'), 10) = $2
      ORDER BY updated_at DESC NULLS LAST
      LIMIT 1
    `,
      [row.organization_id, filePhone],
    );

    const target = correct.rows[0];
    const item = {
      noteId: row.id,
      fileName: row.file_name,
      filePhone,
      from: row.conversation_id,
      fromPhone: row.customer_phone,
      to: target?.id || null,
      toPhone: target?.customer_phone || null,
    };

    if (!APPLY) {
      report.push({ ...item, action: target ? 'would_reassign' : 'would_flag' });
      fixed += 1;
      continue;
    }

    if (target?.id && target.id !== row.conversation_id) {
      // Soft-delete from wrong chat; clone note onto correct chat with same media.
      await c.query('BEGIN');
      try {
        const [src] = (
          await c.query(`SELECT * FROM messages WHERE id = $1`, [row.id])
        ).rows;
        await c.query(
          `UPDATE messages SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [row.id],
        );
        const meta = {
          ...(src.metadata || {}),
          repairedFromConversationId: row.conversation_id,
          repairedAt: new Date().toISOString(),
        };
        const inserted = await c.query(
          `
          INSERT INTO messages (
            organization_id, conversation_id, sender_type, content,
            is_internal, metadata, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,true,$5::jsonb,NOW(),NOW())
          RETURNING id
        `,
          [
            src.organization_id,
            target.id,
            src.sender_type,
            src.content,
            JSON.stringify(meta),
          ],
        );
        // Move/repair lead_activities that point at this media
        if (meta.mediaUrl) {
          await c.query(
            `
            UPDATE lead_activities
            SET metadata = jsonb_set(
              COALESCE(metadata, '{}'::jsonb),
              '{conversationId}',
              to_jsonb($1::text),
              true
            )
            WHERE organization_id = $2
              AND type = 'call'
              AND metadata->>'mediaUrl' = $3
          `,
            [target.id, row.organization_id, meta.mediaUrl],
          );
        }
        await c.query('COMMIT');
        report.push({
          ...item,
          action: 'reassigned',
          newNoteId: inserted.rows[0]?.id,
        });
        fixed += 1;
      } catch (e) {
        await c.query('ROLLBACK');
        report.push({ ...item, action: 'error', error: String(e.message || e) });
      }
    } else {
      report.push({ ...item, action: 'no_target_chat' });
      fixed += 1;
    }
  }

  console.log(JSON.stringify({ fixed, items: report }, null, 2));
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
