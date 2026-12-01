/**
 * One-off backfill: re-run the customer-type (segment) classifier on old leads whose type may be
 * wrong. Uses the same public method the inbound path uses
 * (NurtureClassifierService.classifyInbound, force + reason 'force'), so every decision rule
 * (evidence gate, thresholds, human lock, phone rule) is the production one. No second engine.
 *
 * Selection (one org): leads not deleted, stage kind not won/lost, with a conversation that had a
 * customer message in the last --days (default 60), and
 *   segment_id IS NULL OR segment_classification_status = 'provisional' OR segment_source <> 'human'
 * A human-set (locked) type is never touched.
 *
 * Usage (from backend/, DATABASE_URL in env — the owner runs it through an SSH tunnel to prod):
 *   npx tsx src/scripts/reclassify-segments-backfill.ts --org <orgId>                 # dry run (default)
 *   npx tsx src/scripts/reclassify-segments-backfill.ts --org <orgId> --run           # backup + reclassify
 *   npx tsx src/scripts/reclassify-segments-backfill.ts --org <orgId> --run --limit 10
 *   npx tsx src/scripts/reclassify-segments-backfill.ts --org <orgId> --undo segment-backfill-<YYYYMMDD>
 * Options: --days 60  --batch 25  --sleep-ms 500  --max-usd 5  --limit N  --allow-remote
 *          --concurrency N (leads classified at once, default 1, max 16)
 *          --skip-done-since <ISO> (skip leads already classified since then, e.g. a stopped run)
 *
 * --dry-run  prints count, breakdown by current type, estimated cost; writes nothing.
 * --run      creates leads_segment_backup_<YYYYMMDD> (if missing) for the selected leads, then
 *            classifies in batches; changed leads get nurture_meta.backfill_marker =
 *            'segment-backfill-<YYYYMMDD>'. Stops when ai_usage_logs cost for
 *            lead_nurture_classification since the script started exceeds --max-usd.
 * --undo     restores segment_id / status / source / nurture_meta from the backup for leads that
 *            carry the marker, and clears the marker.
 *
 * Refuses a DATABASE_URL without localhost / 127.0.0.1 unless --allow-remote is given.
 * DISABLE_BACKGROUND_WORKERS=true is set by the first import (lib/backfill-env) so no worker or
 * cron of the app starts in this process.
 */
import './lib/backfill-env.js';
import dotenv from 'dotenv';
import postgres from 'postgres';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { NurtureClassifierService } from '../modules/nurture/services/nurture-classifier.service.js';
import { AiCoreService } from '../modules/ai/services/ai-core.service.js';
import {
  CLASSIFIER_OPERATION,
  effectiveThresholds,
} from '../modules/ai/utils/segment-classification-settings.util.js';
import {
  backfillMarker,
  backupTableName,
  breakdownBySegment,
  dateStamp,
  emptyTally,
  estimateCostUsd,
  formatUsd,
  isLocalDatabaseUrl,
  parseBackfillArgs,
  perCallCostUsd,
  recordTransition,
  type SegmentRow,
} from './lib/segment-backfill.util.js';

dotenv.config({ quiet: true });

const args = parseBackfillArgs(process.argv.slice(2));

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
if (!isLocalDatabaseUrl(dbUrl) && !args.allowRemote) {
  console.error('DATABASE_URL does not point at localhost. Use an SSH tunnel, or pass --allow-remote.');
  process.exit(1);
}
if (!args.org) {
  console.error('--org <organizationId> is required');
  process.exit(1);
}
const orgId = args.org;

const sql = postgres(dbUrl, { max: 2 });

interface SelectedLead extends SegmentRow {
  id: string;
  segment_source: string | null;
}

async function selectLeads(): Promise<SelectedLead[]> {
  const rows = await sql<SelectedLead[]>`
    select l.id, l.segment_id, s.slug as segment_slug, l.segment_classification_status, l.segment_source
    from leads l
    left join lead_stages st on st.id = l.stage_id
    left join nurture_segments s on s.id = l.segment_id
    where l.organization_id = ${orgId}
      and l.deleted_at is null
      and l.conversation_id is not null
      and (st.kind is null or st.kind not in ('won', 'lost'))
      and (l.segment_id is null
           or l.segment_classification_status = 'provisional'
           or l.segment_source is distinct from 'human')
      and l.segment_source is distinct from 'human'
      and (${args.skipDoneSince}::timestamptz is null or not exists (
        select 1 from ai_usage_logs u
        where u.organization_id = l.organization_id
          and u.lead_id = l.id
          and u.operation_type = ${CLASSIFIER_OPERATION}
          and u.created_at >= ${args.skipDoneSince}::timestamptz
      ))
      and exists (
        select 1 from messages m
        where m.conversation_id = l.conversation_id
          and m.sender_type = 'customer'
          and m.deleted_at is null
          and m.created_at >= now() - (${args.days}::int * interval '1 day')
      )
    order by l.updated_at asc
    ${args.limit ? sql`limit ${args.limit}` : sql``}
  `;
  return rows;
}

async function ensureBackup(table: string, leadIds: string[]): Promise<number> {
  await sql.unsafe(`
    create table if not exists ${table} (
      lead_id uuid primary key,
      segment_id uuid,
      segment_classification_status varchar(32),
      segment_source varchar(32),
      nurture_meta jsonb,
      created_at timestamptz not null default now()
    )
  `);
  let inserted = 0;
  for (let i = 0; i < leadIds.length; i += 500) {
    const chunk = leadIds.slice(i, i + 500);
    const res = await sql.unsafe(
      `insert into ${table} (lead_id, segment_id, segment_classification_status, segment_source, nurture_meta)
       select id, segment_id, segment_classification_status, segment_source, nurture_meta
       from leads where id = any($1::uuid[])
       on conflict (lead_id) do nothing`,
      [chunk],
    );
    inserted += res.count;
  }
  return inserted;
}

async function spentSince(start: Date): Promise<number> {
  const [row] = await sql<{ usd: string | null }[]>`
    select coalesce(sum(nullif(cost_estimate, '')::numeric), 0)::text as usd
    from ai_usage_logs
    where organization_id = ${orgId}
      and operation_type = ${CLASSIFIER_OPERATION}
      and created_at >= ${start}
  `;
  return Number(row?.usd ?? 0);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function loadRoute(): Promise<{ provider: string | null; model: string | null }> {
  const [row] = await sql<{ ai: Record<string, any> | null }[]>`
    select settings -> 'aiSettings' as ai from organizations where id = ${orgId}
  `;
  const t = effectiveThresholds(row?.ai ?? null);
  return { provider: t.provider ?? null, model: t.model ?? null };
}

async function dryRun(): Promise<void> {
  const rows = await selectLeads();
  const route = await loadRoute();
  console.log(`Org ${orgId}: ${rows.length} lead(s) selected (customer message in last ${args.days} days).`);
  console.log('Breakdown by current type:');
  for (const [k, v] of Object.entries(breakdownBySegment(rows)).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k}: ${v}`);
  }
  console.log(
    `Classifier route: ${route.provider ?? '(default)'} / ${route.model ?? '(default)'}; ` +
      `${formatUsd(perCallCostUsd(route.provider, route.model))} per call (6k in / 300 out assumed).`,
  );
  console.log(`Estimated cost: ${formatUsd(estimateCostUsd(rows.length, route.provider, route.model))}`);
  console.log('Dry run: nothing written. Add --run to apply.');
}

async function run(): Promise<void> {
  const stamp = dateStamp();
  const table = backupTableName(stamp);
  const marker = backfillMarker(stamp);
  const start = new Date();

  const rows = await selectLeads();
  if (!rows.length) {
    console.log('No leads selected. Nothing to do.');
    return;
  }
  const inserted = await ensureBackup(table, rows.map((r) => r.id));
  console.log(`Backup ${table}: ${inserted} new row(s) (${rows.length} selected).`);

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const classifier = app.get(NurtureClassifierService);
  app.get(AiCoreService); // fail fast if the AI module is not wired
  const tally = emptyTally();
  let stoppedForBudget = false;

  try {
    for (let i = 0; i < rows.length; i += args.batch) {
      const spent = await spentSince(start);
      if (spent >= args.maxUsd) {
        console.log(`Budget guard: ${formatUsd(spent)} spent >= --max-usd ${args.maxUsd}. Stopping.`);
        stoppedForBudget = true;
        break;
      }
      const batch = rows.slice(i, i + args.batch);
      const classifyOne = async (lead: SelectedLead): Promise<void> => {
        tally.processed += 1;
        const before = lead.segment_slug ?? (lead.segment_id ? lead.segment_id : null);
        try {
          const res = await classifier.classifyInbound(orgId, lead.id, {
            force: true,
            reason: 'force',
          });
          if (!res) {
            tally.skipped += 1;
            return;
          }
          const action = res.decision.action;
          if (action === 'conflict') tally.conflicts += 1;
          if (action === 'provisional') tally.leftProvisional += 1;
          if (action === 'skipped' || action === 'locked') tally.skipped += 1;
          const after = res.segmentSlug;
          const changed =
            res.decision.switched ||
            action === 'cleared' ||
            (action === 'auto_apply' && after !== before) ||
            (action === 'provisional' && after !== before);
          if (changed) {
            recordTransition(tally, before, after);
            await sql`
              update leads
              set nurture_meta = jsonb_set(coalesce(nurture_meta, '{}'::jsonb), '{backfill_marker}', ${sql.json(marker)})
              where id = ${lead.id} and organization_id = ${orgId}
            `;
          }
        } catch (err: any) {
          tally.errors += 1;
          console.error(`  lead ${lead.id}: ${err?.message ?? err}`);
        }
      };
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < batch.length) await classifyOne(batch[next++]);
      };
      await Promise.all(Array.from({ length: Math.min(args.concurrency, batch.length) }, worker));
      const spentNow = await spentSince(start);
      console.log(
        `[${Math.min(i + args.batch, rows.length)}/${rows.length}] changed=${tally.changed} ` +
          `provisional=${tally.leftProvisional} conflicts=${tally.conflicts} errors=${tally.errors} spent=${formatUsd(spentNow)}`,
      );
      if (i + args.batch < rows.length && args.sleepMs > 0) await sleep(args.sleepMs);
    }
  } finally {
    await app.close();
  }

  console.log('\nFinal report');
  console.log(`  processed:        ${tally.processed}${stoppedForBudget ? ' (stopped by --max-usd)' : ''}`);
  console.log(`  changed:          ${tally.changed}`);
  for (const [k, v] of Object.entries(tally.transitions).sort((a, b) => b[1] - a[1])) {
    console.log(`    ${k}: ${v}`);
  }
  console.log(`  left provisional: ${tally.leftProvisional}`);
  console.log(`  conflicts:        ${tally.conflicts}`);
  console.log(`  skipped/locked:   ${tally.skipped}`);
  console.log(`  errors:           ${tally.errors}`);
  console.log(`  spent:            ${formatUsd(await spentSince(start))}`);
  console.log(`  marker:           ${marker}  (undo: --undo ${marker})`);
}

async function undo(marker: string): Promise<void> {
  const m = /^segment-backfill-(\d{8})$/.exec(marker);
  if (!m) {
    console.error('Marker must look like segment-backfill-YYYYMMDD');
    process.exit(1);
  }
  const table = backupTableName(m[1]);
  const [exists] = await sql<{ ok: boolean }[]>`select to_regclass(${table}) is not null as ok`;
  if (!exists?.ok) {
    console.error(`Backup table ${table} not found.`);
    process.exit(1);
  }
  const res = await sql.unsafe(
    `update leads l
     set segment_id = b.segment_id,
         segment_classification_status = b.segment_classification_status,
         segment_source = b.segment_source,
         nurture_meta = b.nurture_meta,
         updated_at = now()
     from ${table} b
     where b.lead_id = l.id
       and l.organization_id = $1
       and l.nurture_meta ->> 'backfill_marker' in ($2, $3)
       and l.segment_source is distinct from 'human'`,
    // $3: the 2026-11-03 run stored the marker JSON-encoded twice.
    [orgId, marker, JSON.stringify(marker)],
  );
  console.log(`Restored ${res.count} lead(s) from ${table} (marker ${marker}).`);
  const left = await sql`
    update leads set nurture_meta = nurture_meta - 'backfill_marker'
    where organization_id = ${orgId} and nurture_meta ->> 'backfill_marker' in (${marker}, ${JSON.stringify(marker)})
  `;
  if (left.count) console.log(`Cleared the marker on ${left.count} lead(s) that had no backup row or were set by staff since.`);
}

async function main(): Promise<void> {
  if (args.mode === 'undo') await undo(args.undoMarker!);
  else if (args.mode === 'run') await run();
  else await dryRun();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
