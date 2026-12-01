/**
 * Repair Priyanka's 2026-09-09 mass mis-attach onto Lalit (9781983609).
 *
 * OEM fingerprints still contain the true phone (e.g. `9896052204-2603021117.mp3`).
 * Canonical CRM filenames were forged to `call_9781983609_…`.
 *
 * Usage (from backend/):
 *   node --env-file=.env.host scripts/repair-priyanka-lalit-misattach.mjs
 *   APPLY=1 node --env-file=.env.host scripts/repair-priyanka-lalit-misattach.mjs
 *
 * Requires SSH tunnel to prod on DATABASE_URL host (see .env.host → :5434).
 */
import pg from 'pg';

const DATABASE_URL = process.env.DATABASE_URL;
const APPLY = process.env.APPLY === '1' || process.env.APPLY === 'true';
const USER_EMAIL = process.env.USER_EMAIL || 'priyanka@gmail.com';
const WRONG_PHONE_TAIL = (process.env.WRONG_PHONE_TAIL || '9781983609').replace(
  /\D/g,
  '',
);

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

/** Mirror of fixed phoneFromRecordingFileName (phone-timestamp safe). */
function phoneFromOemName(name) {
  if (!name) return null;
  const base = String(name).replace(/\.[^.]+$/, '');

  const callPref = /^call_(\d{8,15})(?:_|$)/i.exec(base);
  if (callPref?.[1] && looksLikeMobile(callPref[1])) return tail10(callPref[1]);

  const phoneStamp =
    /^(\+?91)?([6-9]\d{9})[-_.]((?:20)?\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?)(?:\D|$)/.exec(
      base,
    );
  if (phoneStamp?.[2] && looksLikeMobile(phoneStamp[2])) {
    return tail10(phoneStamp[2]);
  }

  for (const m of base.matchAll(/(?<!\d)([6-9]\d{9})(?!\d)/g)) {
    if (looksLikeMobile(m[1])) return tail10(m[1]);
  }

  const matches = String(name).match(/\+?\d[\d\s\-()]{7,}\d/g) || [];
  for (const raw of matches) {
    const d = digits(raw);
    if (d.length >= 18) {
      const head10 = d.slice(0, 10);
      if (looksLikeMobile(head10)) return tail10(head10);
      if (d.startsWith('91') && looksLikeMobile(d.slice(2, 12))) {
        return tail10(d.slice(2, 12));
      }
    }
    if (looksLikeMobile(raw)) return tail10(raw);
  }
  return null;
}

function phoneFromFingerprint(fp) {
  if (!fp) return null;
  const base = fp.includes(':') ? fp.slice(fp.lastIndexOf(':') + 1) : fp;
  return phoneFromOemName(base);
}

function oemBasenameFromFingerprint(fp) {
  if (!fp) return null;
  return fp.includes(':') ? fp.slice(fp.lastIndexOf(':') + 1) : fp;
}

function stampFromDate(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function extFromName(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  return m ? `.${m[1].toLowerCase()}` : '.mp3';
}

const c = new pg.Client({ connectionString: DATABASE_URL });

function contactStemFromOem(oemBase) {
  if (!oemBase) return '';
  let stem = String(oemBase).replace(/\.[^.]+$/, '');
  // Drop trailing OEM timestamp (yyMMddHHmm / yyyyMMddHHmmss)
  stem = stem.replace(/[-_]?(?:20)?\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?$/, '');
  stem = stem.replace(/[?？!！]+/g, ' ');
  stem = stem.replace(/[^\p{L}\p{N}\s]+/gu, ' ');
  stem = stem.replace(/\s+/g, ' ').trim().toLowerCase();
  return stem;
}

/** Prefer unique assigned-to-user match; then strong alias tokens. */
async function findConversationByContactStem(orgId, userId, oemBase) {
  const stem = contactStemFromOem(oemBase);
  if (stem.length < 3) return null;
  // Ambiguous / non-CRM labels — never guess
  if (
    ['bhai', 'boss', 'life line', 'lifeline', 'airtel', 'airtel warning spam'].some(
      (g) => stem === g || stem.startsWith(g + ' '),
    )
  ) {
    return null;
  }

  const pickUnique = (rows, label) => {
    if (rows.length === 1) return { ...rows[0], matchStem: label };
    const exact = rows.filter((row) => {
      const n = String(row.name || '')
        .trim()
        .toLowerCase();
      return n === label || n.startsWith(label + ' ');
    });
    if (exact.length === 1) return { ...exact[0], matchStem: label };
    return null;
  };

  const search = async (needle, mineOnly) => {
    const r = await c.query(
      `
      SELECT c.id, c.customer_phone, c.active_lead_id, c.assigned_user_id, l.name, l.phone
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      WHERE l.organization_id = $1
        AND l.deleted_at IS NULL
        AND c.deleted_at IS NULL
        AND ($4::boolean = false OR l.assigned_user_id = $2::uuid)
        AND (
          lower(l.name) = $3
          OR lower(l.name) LIKE $3 || ' %%'
          OR lower(l.name) LIKE '%% ' || $3
          OR lower(replace(l.name, '  ', ' ')) LIKE '%%' || $3 || '%%'
        )
      ORDER BY
        CASE WHEN l.assigned_user_id = $2::uuid THEN 0 ELSE 1 END,
        CASE WHEN lower(l.name) = $3 THEN 0
             WHEN lower(l.name) LIKE $3 || ' %%' THEN 1
             ELSE 2 END,
        l.updated_at DESC NULLS LAST
      LIMIT 8
    `,
      [orgId, userId, needle, mineOnly],
    );
    return r.rows;
  };

  let hit = pickUnique(await search(stem, true), stem);
  if (hit) return hit;

  // Alias tokens for noisy OEM contact labels
  const aliases = [];
  if (stem.includes('chari')) aliases.push('chari');
  if (stem.includes('dinesh')) aliases.push('dinesh ji');
  if (stem.includes('mohsin')) aliases.push('mohsin');
  if (stem.includes('devendra')) aliases.push('devendra');
  // "mon chéri" / similar — too ambiguous against many Monu* leads; leave unmatched.
  for (const a of aliases) {
    hit = pickUnique(await search(a, true), a);
    if (hit) return hit;
    // Org-wide only for distinctive tokens
    if (['chari', 'mohsin', 'devendra'].includes(a)) {
      hit = pickUnique(await search(a, false), a);
      if (hit) return hit;
    }
  }
  return null;
}

/** Parse OEM `…-yyMMddHHmm[ss]` into Date (local IST wall → UTC Date). */
function calledAtFromOemBasename(oemBase) {
  if (!oemBase) return null;
  const m =
    /(?:^|[-_])((?:20)?\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])([0-5]\d)([0-5]\d)?(?:\.[^.]+)?$/.exec(
      String(oemBase),
    );
  if (!m) return null;
  let yy = m[1];
  if (yy.length === 2) yy = `20${yy}`;
  const iso = `${yy}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}+05:30`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function findConversation(orgId, phoneTail) {
  const r = await c.query(
    `
    SELECT id, customer_phone, active_lead_id, assigned_user_id
    FROM conversations
    WHERE organization_id = $1
      AND deleted_at IS NULL
      AND right(regexp_replace(coalesce(customer_phone, ''), '[^0-9]', '', 'g'), 10) = $2
    ORDER BY
      CASE WHEN active_lead_id IS NOT NULL THEN 0 ELSE 1 END,
      updated_at DESC NULLS LAST
    LIMIT 1
  `,
    [orgId, phoneTail],
  );
  return r.rows[0] || null;
}

async function ensureConversationAndLead(orgId, userId, phoneTail, displayName) {
  const existing = await findConversation(orgId, phoneTail);
  if (existing) return existing;

  const phone = phoneTail.length === 10 ? `91${phoneTail}` : phoneTail;
  const stage = await c.query(
    `
    SELECT id FROM lead_stages
    WHERE organization_id = $1 AND kind = 'open'
    ORDER BY "order" ASC NULLS LAST, created_at ASC
    LIMIT 1
  `,
    [orgId],
  );
  const stageId = stage.rows[0]?.id || null;

  const conv = await c.query(
    `
    INSERT INTO conversations (
      organization_id, customer_phone, assigned_user_id, status, ai_status,
      unread_count, labels, created_at, updated_at
    ) VALUES ($1, $2, $3, 'open', 'paused_by_human', 0, '[]'::jsonb, NOW(), NOW())
    RETURNING id, customer_phone, active_lead_id, assigned_user_id
  `,
    [orgId, phone, userId],
  );
  const conversationId = conv.rows[0].id;

  const lead = await c.query(
    `
    INSERT INTO leads (
      organization_id, conversation_id, name, phone, assigned_user_id,
      stage_id, is_open, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, true, NOW(), NOW()
    )
    RETURNING id
  `,
    [
      orgId,
      conversationId,
      displayName || phoneTail,
      phone,
      userId,
      stageId,
    ],
  );

  await c.query(
    `
    UPDATE conversations
    SET active_lead_id = $1, updated_at = NOW()
    WHERE id = $2
  `,
    [lead.rows[0].id, conversationId],
  );

  return {
    id: conversationId,
    customer_phone: phone,
    active_lead_id: lead.rows[0].id,
    assigned_user_id: userId,
    created: true,
  };
}

async function main() {
  await c.connect();
  console.error(`mode=${APPLY ? 'APPLY' : 'DRY-RUN'} email=${USER_EMAIL}`);

  const userRes = await c.query(
    `SELECT id::text, email, name FROM users WHERE email ILIKE $1 LIMIT 1`,
    [USER_EMAIL],
  );
  if (!userRes.rows[0]) throw new Error(`user not found: ${USER_EMAIL}`);
  const userId = userRes.rows[0].id;
  console.error('user', userRes.rows[0]);

  const mem = await c.query(
    `
    SELECT organization_id::text AS org_id
    FROM organization_memberships
    WHERE user_id = $1::uuid
    ORDER BY created_at ASC
    LIMIT 1
  `,
    [userId],
  );
  const orgId = mem.rows[0]?.org_id;
  if (!orgId) throw new Error('no organization membership');

  const rows = await c.query(
    `
    SELECT
      m.id AS note_id,
      m.organization_id,
      m.conversation_id AS wrong_conversation_id,
      m.sender_type,
      m.content,
      m.metadata,
      m.created_at,
      e.id AS event_id,
      e.source_fingerprint,
      e.file_name AS event_file_name,
      e.called_at,
      e.started_at,
      e.ended_at,
      e.duration_seconds,
      e.phone AS event_phone,
      e.lead_id AS event_lead_id
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    JOIN agent_phone_call_events e ON e.note_id = m.id
    WHERE m.is_internal = true
      AND m.deleted_at IS NULL
      AND c.deleted_at IS NULL
      AND (m.metadata->>'isCallRecording') = 'true'
      AND (m.metadata->>'sentBy') = $1
      AND m.organization_id = $2::uuid
      AND right(regexp_replace(coalesce(c.customer_phone, ''), '[^0-9]', '', 'g'), 10) = $3
      AND m.created_at >= (TIMESTAMP '2026-09-09 00:00:00' AT TIME ZONE 'Asia/Kolkata')
      AND m.created_at <  (TIMESTAMP '2026-09-10 00:00:00' AT TIME ZONE 'Asia/Kolkata')
    ORDER BY m.created_at
  `,
    [userId, orgId, WRONG_PHONE_TAIL],
  );

  console.error(`candidates=${rows.rows.length}`);

  const report = [];
  let reassigned = 0;
  let createdChats = 0;
  let skipped = 0;
  let errors = 0;

  for (const row of rows.rows) {
    const oemBase = oemBasenameFromFingerprint(row.source_fingerprint);
    let truthPhone = phoneFromFingerprint(row.source_fingerprint);
    let nameMatch = null;
    if (!truthPhone || truthPhone === WRONG_PHONE_TAIL) {
      nameMatch = await findConversationByContactStem(orgId, userId, oemBase);
      if (nameMatch?.phone && looksLikeMobile(nameMatch.phone)) {
        truthPhone = tail10(nameMatch.phone);
      } else if (nameMatch?.customer_phone && looksLikeMobile(nameMatch.customer_phone)) {
        truthPhone = tail10(nameMatch.customer_phone);
      }
    }

    const item = {
      noteId: row.note_id,
      eventId: row.event_id,
      oemBase,
      truthPhone,
      wrongConversationId: row.wrong_conversation_id,
      nameMatch: nameMatch?.name || null,
    };

    if ((!truthPhone || truthPhone === WRONG_PHONE_TAIL) && !nameMatch?.id) {
      const stampGuess =
        calledAtFromOemBasename(oemBase) ||
        row.called_at ||
        row.ended_at ||
        row.started_at ||
        row.created_at;
      const stampDate =
        stampGuess instanceof Date ? stampGuess : new Date(stampGuess);

      if (!APPLY) {
        skipped += 1;
        report.push({
          ...item,
          action: 'would_detach_unmatched',
          historicalCalledAt: stampDate.toISOString(),
        });
        continue;
      }

      try {
        await c.query('BEGIN');
        await c.query(
          `UPDATE messages SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [row.note_id],
        );
        await c.query(
          `
          UPDATE agent_phone_call_events
          SET
            is_crm = false,
            conversation_id = NULL,
            lead_id = NULL,
            note_id = NULL,
            phone = NULL,
            called_at = COALESCE(called_at, $1::timestamptz),
            file_name = $2,
            updated_at = NOW()
          WHERE id = $3::uuid
        `,
          [stampDate, oemBase || row.event_file_name, row.event_id],
        );
        if (row.metadata?.mediaUrl) {
          await c.query(
            `
            UPDATE lead_activities
            SET metadata = jsonb_set(
              COALESCE(metadata, '{}'::jsonb),
              '{detachedFromWrongLead}',
              'true'::jsonb,
              true
            )
            WHERE organization_id = $1
              AND type = 'call'
              AND metadata->>'mediaUrl' = $2
          `,
            [orgId, row.metadata.mediaUrl],
          );
        }
        await c.query('COMMIT');
        skipped += 1;
        report.push({
          ...item,
          action: 'detached_unmatched',
          historicalCalledAt: stampDate.toISOString(),
        });
      } catch (e) {
        await c.query('ROLLBACK');
        errors += 1;
        report.push({
          ...item,
          action: 'error',
          error: String(e.message || e),
        });
      }
      continue;
    }

    const calledAt =
      row.called_at ||
      calledAtFromOemBasename(oemBase) ||
      row.ended_at ||
      row.started_at ||
      (row.metadata?.endedAt ? new Date(row.metadata.endedAt) : null) ||
      row.created_at;

    const stampDate = calledAt instanceof Date ? calledAt : new Date(calledAt);
    const ext = extFromName(row.metadata?.fileName || row.event_file_name || oemBase);
    const phoneForFile =
      truthPhone && truthPhone !== WRONG_PHONE_TAIL
        ? truthPhone
        : tail10(nameMatch?.customer_phone || nameMatch?.phone || 'unknown');
    const correctedFileName =
      phoneForFile && phoneForFile !== 'unknown'
        ? `call_${phoneForFile}_${stampFromDate(stampDate)}${ext}`
        : `call_unknown_${stampFromDate(stampDate)}${ext}`;

    if (!APPLY) {
      let existing = null;
      if (truthPhone && truthPhone !== WRONG_PHONE_TAIL) {
        existing = await findConversation(orgId, truthPhone);
      } else if (nameMatch?.id) {
        existing = nameMatch;
      }
      report.push({
        ...item,
        action: existing
          ? nameMatch && !phoneFromFingerprint(row.source_fingerprint)
            ? 'would_reassign_by_name'
            : 'would_reassign'
          : 'would_create_chat_and_reassign',
        targetConversationId: existing?.id || null,
        correctedFileName,
        historicalCalledAt: stampDate.toISOString(),
      });
      reassigned += 1;
      continue;
    }

    try {
      await c.query('BEGIN');
      let target;
      if (nameMatch?.id && (!truthPhone || truthPhone === WRONG_PHONE_TAIL)) {
        target = {
          id: nameMatch.id,
          customer_phone: nameMatch.customer_phone,
          active_lead_id: nameMatch.active_lead_id,
          assigned_user_id: nameMatch.assigned_user_id,
          created: false,
        };
        truthPhone = phoneForFile;
      } else {
        target = await ensureConversationAndLead(
          orgId,
          userId,
          truthPhone,
          nameMatch?.name || truthPhone,
        );
        if (target.created) createdChats += 1;
      }

      if (target.id === row.wrong_conversation_id) {
        await c.query('ROLLBACK');
        skipped += 1;
        report.push({ ...item, action: 'skip_same_conversation' });
        continue;
      }

      const meta = {
        ...(row.metadata || {}),
        fileName: correctedFileName,
        originalFileName: oemBase || row.metadata?.originalFileName || null,
        phone: truthPhone || phoneForFile,
        repairedFromConversationId: row.wrong_conversation_id,
        repairedAt: new Date().toISOString(),
        repairedReason: 'priyanka_lalit_mass_misattach_2026-09-09',
        startedAt:
          row.started_at?.toISOString?.() ||
          row.metadata?.startedAt ||
          stampDate.toISOString(),
        endedAt:
          row.ended_at?.toISOString?.() ||
          row.metadata?.endedAt ||
          stampDate.toISOString(),
        calledAt: stampDate.toISOString(),
        durationSeconds:
          row.duration_seconds ?? row.metadata?.durationSeconds ?? null,
      };

      await c.query(
        `UPDATE messages SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [row.note_id],
      );

      const inserted = await c.query(
        `
        INSERT INTO messages (
          organization_id, conversation_id, sender_type, content,
          is_internal, metadata, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,true,$5::jsonb,$6,NOW())
        RETURNING id
      `,
        [
          row.organization_id,
          target.id,
          row.sender_type || 'agent',
          row.content || 'Call recording',
          JSON.stringify(meta),
          // Keep historical timeline in the chat (not the wrong upload burst time).
          stampDate,
        ],
      );
      const newNoteId = inserted.rows[0].id;

      if (meta.mediaUrl) {
        await c.query(
          `
          UPDATE lead_activities
          SET
            lead_id = COALESCE($1::uuid, lead_id),
            metadata = jsonb_set(
              COALESCE(metadata, '{}'::jsonb),
              '{conversationId}',
              to_jsonb($2::text),
              true
            )
          WHERE organization_id = $3
            AND type = 'call'
            AND metadata->>'mediaUrl' = $4
        `,
          [
            target.active_lead_id || row.event_lead_id,
            target.id,
            orgId,
            meta.mediaUrl,
          ],
        );
      }

      await c.query(
        `
        UPDATE agent_phone_call_events
        SET
          phone = $1,
          conversation_id = $2,
          lead_id = COALESCE($3::uuid, lead_id),
          note_id = $4::uuid,
          file_name = $5,
          called_at = COALESCE(called_at, $6::timestamptz),
          updated_at = NOW()
        WHERE id = $7::uuid
      `,
        [
          truthPhone || phoneForFile
            ? `91${truthPhone || phoneForFile}`
            : row.event_phone,
          target.id,
          target.active_lead_id || null,
          newNoteId,
          correctedFileName,
          stampDate,
          row.event_id,
        ],
      );

      await c.query('COMMIT');
      reassigned += 1;
      report.push({
        ...item,
        action: target.created
          ? 'created_chat_and_reassigned'
          : nameMatch && !phoneFromFingerprint(row.source_fingerprint)
            ? 'reassigned_by_name'
            : 'reassigned',
        targetConversationId: target.id,
        newNoteId,
        correctedFileName,
        historicalCalledAt: stampDate.toISOString(),
      });
    } catch (e) {
      await c.query('ROLLBACK');
      errors += 1;
      report.push({
        ...item,
        action: 'error',
        error: String(e.message || e),
      });
    }
  }

  const summary = {
    mode: APPLY ? 'APPLY' : 'DRY-RUN',
    candidates: rows.rows.length,
    reassigned,
    createdChats,
    skipped,
    errors,
  };
  console.log(JSON.stringify({ summary, items: report }, null, 2));
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
