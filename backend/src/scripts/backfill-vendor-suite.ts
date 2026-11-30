/**
 * One-time vendor-suite backfill (docs/vendors/contracts.md §5). Runs on prod once, right after the
 * merge, through the app's own services (same rules as the live paths, no second engine).
 *
 * Usage (inside the backend container, or from backend/ with DATABASE_URL set):
 *   node dist/src/scripts/backfill-vendor-suite.js --org <id> --dry-run
 *   node dist/src/scripts/backfill-vendor-suite.js --org <id>
 *   node dist/src/scripts/backfill-vendor-suite.js --org <id> --steps verdict,profile --limit 50
 * Options:
 *   --org <id>        one organization (default: every org with vendor profiles or sweep candidates)
 *   --dry-run         print per step: rows to do, estimated cost (USD) and spend-cap headroom; writes nothing
 *   --steps a,b       any of sweep,source,verdict,media,profile,pdf (default: all, in that order)
 *   --limit N         at most N rows per step per org
 *   --force           verdict / profile: also redo rows already done (a person's verdict is still kept)
 *
 * Safe, idempotent and resumable: every step skips rows already done (profile exists for the lead /
 * chat / phone; source set; verdict_at set; vendor_media row for the message; profiled_at set;
 * catalogue for the message). Progress every 25 rows. Ctrl-C finishes the current row and stops;
 * run the same command again to resume. Stops at the org's AI spend cap and says where to resume.
 * Never sets status 'removed', never deletes, never merges (duplicates are listed for review on the
 * Vendors page). DISABLE_BACKGROUND_WORKERS=true is set by the first import; queued jobs this run
 * creates for its own rows are taken back and done inline.
 */
import './lib/backfill-env.js';
import dotenv from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import { AiCoreService } from '../modules/ai/services/ai-core.service.js';
import { VendorsService, isSpendCapError } from '../modules/vendors/vendors.service.js';
import { VendorVerdictService } from '../modules/vendors/vendor-verdict.service.js';
import { VendorProfilerService } from '../modules/vendors/vendor-profiler.service.js';
import { VendorMediaService } from '../modules/vendors/vendor-media.service.js';
import { VendorCatalogueService } from '../modules/vendors/vendor-catalogue.service.js';
import {
  VENDOR_MAX_ATTEMPTS,
  VENDOR_MEDIA_QUEUE,
  VENDOR_PROFILE_QUEUE,
  type VendorProfileJobData,
} from '../modules/vendors/vendor-suite.types.js';

dotenv.config({ quiet: true });

const STEPS = ['sweep', 'source', 'verdict', 'media', 'profile', 'pdf'] as const;
type Step = (typeof STEPS)[number];

/** Rough per-unit costs (USD) for the dry-run estimate. */
const COST = {
  photo: 0.0004 + 0.0002, // caption + embedding
  verdict: 0.004,
  profile: 0.006,
  pdfPage: 0.001,
};
/** PDF pages are unknown before reading: estimate per file. */
const EST_PAGES_PER_PDF = 10;

interface Args {
  org: string | null;
  dryRun: boolean;
  steps: Step[];
  limit: number | null;
  force: boolean;
}

function parseArgs(argv: string[]): Args {
  const get = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const stepsRaw = get('--steps');
  const steps = stepsRaw
    ? stepsRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is Step => (STEPS as readonly string[]).includes(s))
    : [...STEPS];
  if (stepsRaw && !steps.length) {
    console.error(`--steps must be some of: ${STEPS.join(',')}`);
    process.exit(1);
  }
  const limitRaw = get('--limit');
  const limit = limitRaw ? Math.max(1, Math.floor(Number(limitRaw))) : null;
  if (limitRaw && !Number.isFinite(limit as number)) {
    console.error('--limit must be a number');
    process.exit(1);
  }
  const org = get('--org') ?? null;
  if (org && !/^[0-9a-f-]{36}$/i.test(org)) {
    console.error('--org must be an organization id (uuid)');
    process.exit(1);
  }
  return { org, dryRun: argv.includes('--dry-run'), steps, limit, force: argv.includes('--force') };
}

const args = parseArgs(process.argv.slice(2));
// Same rule as main.ts: a stray rejection from a background storage call (S3/R2 503 with an HTML
// body) must not kill a long backfill half way. Anything else is logged; the row loop keeps going.
process.on('unhandledRejection', (reason: unknown) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  console.error('[unhandledRejection]', msg);
});
let stopRequested = false;
process.on('SIGINT', () => {
  if (stopRequested) process.exit(130);
  stopRequested = true;
  console.log('\nStopping after the current row (Ctrl-C again to quit now)...');
});

const usd = (n: number) => `$${n.toFixed(2)}`;
const n = (v: unknown) => Number(v) || 0;

class SpendCapStop extends Error {}

async function main() {
  const dbUrl = process.env.DATABASE_URL || '';
  const host = (() => {
    try {
      return new URL(dbUrl).host;
    } catch {
      return 'unknown';
    }
  })();
  console.log(`Vendor suite backfill — db ${host} — ${args.dryRun ? 'DRY RUN (writes nothing)' : 'RUN'} — steps ${args.steps.join(', ')}`);

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const db = app.get(DatabaseService).db;
  const vendors = app.get(VendorsService);
  const verdicts = app.get(VendorVerdictService);
  const profiler = app.get(VendorProfilerService);
  const media = app.get(VendorMediaService);
  const catalogues = app.get(VendorCatalogueService);
  const aiCore = app.get(AiCoreService);
  let mediaQueue: Queue | null = null;
  try {
    mediaQueue = app.get<Queue>(getQueueToken(VENDOR_MEDIA_QUEUE), { strict: false });
  } catch {
    mediaQueue = null;
  }

  let profileQueue: Queue<VendorProfileJobData> | null = null;
  try {
    profileQueue = app.get<Queue<VendorProfileJobData>>(getQueueToken(VENDOR_PROFILE_QUEUE), { strict: false });
  } catch {
    profileQueue = null;
  }

  /**
   * Remove this org's waiting / delayed vendor-profile jobs. addFromRefs / ingest / readCatalogue ask
   * for a re-profile on the shared Redis; without this the prod worker would profile the same
   * vendors this script profiles (or just profiled) and pay twice. Run at the start of each org and
   * after the media and pdf steps.
   */
  const dropQueuedProfileJobs = async (org: string): Promise<number> => {
    if (!profileQueue || args.dryRun) return 0;
    // The request events are handled async: give in-flight enqueues a moment to land.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    let removed = 0;
    try {
      const jobs = await profileQueue.getJobs(['waiting', 'delayed', 'prioritized'], 0, 5000);
      for (const job of jobs) {
        if (job?.data?.organizationId !== org) continue;
        try {
          await job.remove();
          removed++;
        } catch {
          // picked up by a worker meanwhile: nothing to do
        }
      }
    } catch (err) {
      console.warn(`  could not clear queued profile jobs: ${(err as Error)?.message || err}`);
    }
    if (removed) console.log(`  removed ${removed} queued profile job(s) for this org (this run profiles inline).`);
    return removed;
  };

  /** Take back a job this run just queued (so the prod worker does not do it twice); true = do it inline. */
  const takeBack = async (jobId: string): Promise<boolean> => {
    if (!mediaQueue) return true;
    try {
      const job = await mediaQueue.getJob(jobId);
      if (!job) return true;
      const state = await job.getState();
      if (state === 'waiting' || state === 'delayed' || state === 'prioritized') {
        await job.remove();
        return true;
      }
      return state === 'completed' || state === 'failed' || state === 'unknown';
    } catch {
      return true;
    }
  };

  const orgIds = args.org
    ? [args.org]
    : (
        (await db.execute(sql`
          select distinct organization_id::text as id from vendor_profiles
          union
          select distinct l.organization_id::text from leads l
          join conversations c on c.id = l.conversation_id
          where l.deleted_at is null and l.is_open = true
            and exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(c.labels) = 'array' then c.labels else '[]'::jsonb end) t
                        where t ~* '^\\s*(type\\s*:\\s*)?(vendor|sup{1,2}lier)s?\\y')
        `)) as unknown as Array<{ id: string }>
      ).map((r) => r.id);

  const progress = (step: string, i: number, total: number) => {
    if (i % 25 === 0 || i === total) console.log(`  [${step}] ${i}/${total}`);
  };

  for (const org of orgIds) {
    if (stopRequested) break;
    console.log(`\n=== Organization ${org} ===`);
    try {
      const cap = await aiCore.getSpendCapStatus(org);
      const day = cap.dailySpendCapUsd ? `${usd(Math.max(0, cap.dailySpendCapUsd - cap.spentTodayUsd))} left of ${usd(cap.dailySpendCapUsd)} today` : 'no daily cap';
      const month = cap.monthlySpendCapUsd
        ? `${usd(Math.max(0, cap.monthlySpendCapUsd - cap.spentThisMonthUsd))} left of ${usd(cap.monthlySpendCapUsd)} this month`
        : 'no monthly cap';
      console.log(`Spend cap: ${day}; ${month}${cap.pausedAt ? ` — AI PAUSED since ${cap.pausedAt}` : ''}`);
      const s = await vendors.getSuiteSettings(org);
      console.log(
        `Vendor settings: AI processing ${s.aiProcessing ? 'on' : 'OFF'}; photos today ${s.usedToday.photos}/${s.dailyPhotoLimit}; pages today ${s.usedToday.pages}/${s.dailyPageLimit}`,
      );
      if (!s.aiProcessing) console.log('  Vendor AI processing is off: verdict (AI part), media embeds, profile and pdf will skip.');
    } catch (err) {
      console.log(`Spend cap: unknown (${(err as Error)?.message || err})`);
    }

    let estTotal = 0;
    await dropQueuedProfileJobs(org);
    try {
      for (const step of args.steps) {
        if (stopRequested) break;
        const lim = args.limit ?? 100000;
        switch (step) {
          // ── sweep: profiles for open, newest-per-chat, phone-deduped vendor leads ─────────────
          case 'sweep': {
            const cands = await vendors.findVendorSweepCandidates({ organizationId: org, limit: Math.min(lim, 5000) });
            const dups = await vendors.duplicates(org);
            console.log(`[sweep] ${cands.length} lead(s) to profile (label ${cands.filter((c) => c.source === 'label').length}, customer type ${cands.filter((c) => c.source === 'customer_type').length}); ${dups.groups.length} duplicate group(s) to review on the Vendors page (not merged here).`);
            if (args.dryRun) break;
            let i = 0;
            let made = 0;
            for (const c of cands) {
              if (stopRequested) break;
              try {
                if (await vendors.ensureVendorFromLead(c.organizationId, c.leadId, c.source)) made++;
              } catch (err) {
                console.warn(`  [sweep] lead ${c.leadId}: ${(err as Error)?.message || err}`);
              }
              progress('sweep', ++i, cands.length);
            }
            console.log(`[sweep] created ${made} profile(s).`);
            break;
          }

          // ── source: where each old profile came from ─────────────────────────────────────────
          case 'source': {
            const [{ todo }] = (await db.execute(sql`
              select count(*)::int as todo from vendor_profiles where organization_id = ${org} and source is null
            `)) as unknown as Array<{ todo: number }>;
            console.log(`[source] ${n(todo)} profile(s) without a source.`);
            if (args.dryRun || !n(todo)) break;
            const res = (await db.execute(sql`
              with pick as (
                select p.id,
                  case
                    when l.source = 'web_capture' then 'capture'
                    when l.source = 'import' and l.conversation_id is null then 'import'
                    when exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(l.tags) = 'array' then l.tags else '[]'::jsonb end) t
                                 where t ~* '^\\s*(type\\s*:\\s*)?(vendor|sup{1,2}lier)s?\\y')
                      or exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(c.labels) = 'array' then c.labels else '[]'::jsonb end) t
                                 where t ~* '^\\s*(type\\s*:\\s*)?(vendor|sup{1,2}lier)s?\\y')
                      then 'label'
                    when l.segment_id in (
                      select s.id from nurture_segments s
                      left join segment_playbooks sp on sp.segment_id = s.id and sp.organization_id = s.organization_id and sp.is_active = true
                      where s.organization_id = ${org} and (sp.mode = 'collect' or s.label ~* 'vendor|suppl|supl' or s.slug ~* 'vendor|suppl|supl'))
                      then 'customer_type'
                    else 'chat'
                  end as src
                from vendor_profiles p
                join leads l on l.id = p.lead_id
                left join conversations c on c.id = l.conversation_id
                where p.organization_id = ${org} and p.source is null
                limit ${lim}
              )
              update vendor_profiles p set source = pick.src
              from pick where p.id = pick.id and p.source is null
              returning p.id
            `)) as unknown as Array<{ id: string }>;
            console.log(`[source] set on ${res.length} profile(s).`);
            break;
          }

          // ── verdict: the vendor check (rules, then AI) ───────────────────────────────────────
          case 'verdict': {
            const rows = (await db.execute(sql`
              select p.id from vendor_profiles p
              join leads l on l.id = p.lead_id and l.deleted_at is null
              where p.organization_id = ${org} and p.status <> 'removed' and p.merged_into_id is null
                and p.verdict_source is distinct from 'human'
                ${args.force ? sql`` : sql`and p.verdict_at is null`}
              order by p.created_at
              limit ${lim}
            `)) as unknown as Array<{ id: string }>;
            const est = rows.length * COST.verdict;
            estTotal += est;
            console.log(`[verdict] ${rows.length} vendor(s) to check — up to ~${usd(est)} (rule hits cost nothing).`);
            if (args.dryRun) break;
            const tally: Record<string, number> = {};
            let i = 0;
            for (const r of rows) {
              if (stopRequested) break;
              try {
                const v = await verdicts.checkVendor(org, r.id, { force: false });
                tally[v.verdict] = (tally[v.verdict] ?? 0) + 1;
              } catch (err) {
                if (isSpendCapError(err)) throw new SpendCapStop(`verdict (vendor ${r.id})`);
                console.warn(`  [verdict] ${r.id}: ${(err as Error)?.message || err}`);
              }
              progress('verdict', ++i, rows.length);
            }
            console.log(`[verdict] done: ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}. Wrong ones are now on "AI says not a vendor" for a person to decide.`);
            break;
          }

          // ── media: old customer photos on vendor chats → photo library (+ describe / embed) ─
          case 'media': {
            const rows = (await db.execute(sql`
              select p.id as vendor_id, m.id as message_id, m.metadata->>'storageKey' as storage_key,
                     m.metadata->>'mediaUrl' as media_url
              from vendor_profiles p
              join leads l on l.id = p.lead_id and l.deleted_at is null
              join messages m on m.conversation_id = l.conversation_id
              where p.organization_id = ${org} and p.status <> 'removed' and p.merged_into_id is null
                and m.sender_type = 'customer' and m.is_internal = false and m.deleted_at is null
                and (m.metadata->>'mediaType' = 'image' or coalesce(m.metadata->>'mimeType', '') like 'image/%')
                and (coalesce(m.metadata->>'storageKey', '') <> '' or coalesce(m.metadata->>'mediaUrl', '') ~* '^https?://')
                and not exists (select 1 from vendor_media vm where vm.vendor_id = p.id and vm.source_ref = m.id::text)
              order by m.created_at
              limit ${lim}
            `)) as unknown as Array<{ vendor_id: string; message_id: string; storage_key: string | null; media_url: string | null }>;
            const [{ pending }] = (await db.execute(sql`
              select count(*)::int as pending from vendor_media
              where organization_id = ${org} and deleted_at is null and embedded_at is null and embed_attempts < ${VENDOR_MAX_ATTEMPTS}
            `)) as unknown as Array<{ pending: number }>;
            const est = (rows.length + n(pending)) * COST.photo;
            estTotal += est;
            const budget = await vendors.remainingDailyBudget(org, 'photos');
            console.log(`[media] ${rows.length} photo message(s) to add, ${n(pending)} saved photo(s) still to embed — ~${usd(est)}; daily photo limit left today: ${budget}.`);
            if (rows.length + n(pending) > budget) {
              console.log('  More photos than today\'s limit: raise "Daily photo limit" in Vendor settings, or the rest is embedded by the nightly sweep over the next days.');
            }
            if (args.dryRun) break;
            let i = 0;
            let added = 0;
            let embedded = 0;
            const embedInline = async (mediaId: string) => {
              if (!(await takeBack(`vendor-media-${mediaId}`))) return;
              const outcome = await media.embedMedia(org, mediaId);
              if (outcome === 'spend_cap') throw new SpendCapStop(`media embed (photo ${mediaId})`);
              if (outcome === 'embedded') embedded++;
            };
            for (const r of rows) {
              if (stopRequested) break;
              try {
                const res = await media.addFromRefs(
                  org,
                  r.vendor_id,
                  [
                    {
                      storageKey: r.storage_key || undefined,
                      url: r.media_url && /^https?:\/\//i.test(r.media_url) ? r.media_url : undefined,
                      mediaType: 'image',
                      messageId: r.message_id,
                    },
                  ],
                  { source: 'chat', sourceRef: r.message_id },
                );
                added += res.added;
                for (const id of res.mediaIds) await embedInline(id);
              } catch (err) {
                if (err instanceof SpendCapStop) throw err;
                if (isSpendCapError(err)) throw new SpendCapStop(`media (message ${r.message_id})`);
                console.warn(`  [media] message ${r.message_id}: ${(err as Error)?.message || err}`);
              }
              progress('media', ++i, rows.length);
            }
            // Photos saved earlier (live path or a stopped run) that are still not embedded.
            const left = (await db.execute(sql`
              select id from vendor_media
              where organization_id = ${org} and deleted_at is null and embedded_at is null and embed_attempts < ${VENDOR_MAX_ATTEMPTS}
              order by created_at
              limit ${lim}
            `)) as unknown as Array<{ id: string }>;
            for (const r of left) {
              if (stopRequested) break;
              if ((await vendors.remainingDailyBudget(org, 'photos')) <= 0) {
                console.log('  [media] daily photo limit reached; the rest waits (nightly sweep or a rerun tomorrow).');
                break;
              }
              try {
                await embedInline(r.id);
              } catch (err) {
                if (err instanceof SpendCapStop) throw err;
                if (isSpendCapError(err)) throw new SpendCapStop(`media embed (photo ${r.id})`);
                console.warn(`  [media] photo ${r.id}: ${(err as Error)?.message || err}`);
              }
            }
            console.log(`[media] added ${added} photo(s); described + embedded ${embedded}.`);
            await dropQueuedProfileJobs(org);
            break;
          }

          // ── profile: what each vendor sells (offerings, summary, categories) ─────────────────
          case 'profile': {
            const rows = (await db.execute(sql`
              select p.id from vendor_profiles p
              join leads l on l.id = p.lead_id and l.deleted_at is null
              where p.organization_id = ${org} and p.status not in ('removed', 'suggested_remove') and p.merged_into_id is null
                ${args.force ? sql`` : sql`and p.profiled_at is null and p.profile_attempts < ${VENDOR_MAX_ATTEMPTS}`}
              order by p.created_at
              limit ${lim}
            `)) as unknown as Array<{ id: string }>;
            const est = rows.length * COST.profile;
            estTotal += est;
            console.log(`[profile] ${rows.length} vendor(s) to profile — ~${usd(est)}.`);
            if (args.dryRun) break;
            let i = 0;
            let offerings = 0;
            const skipped: Record<string, number> = {};
            for (const r of rows) {
              if (stopRequested) break;
              try {
                const res = await profiler.profileVendor(org, r.id, { force: args.force });
                offerings += res.offerings;
                if (res.skipped) skipped[res.skipped] = (skipped[res.skipped] ?? 0) + 1;
              } catch (err) {
                if (isSpendCapError(err)) throw new SpendCapStop(`profile (vendor ${r.id})`);
                console.warn(`  [profile] ${r.id}: ${(err as Error)?.message || err}`);
              }
              progress('profile', ++i, rows.length);
            }
            console.log(`[profile] ${offerings} offering(s) recorded; skipped: ${Object.entries(skipped).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`);
            break;
          }

          // ── pdf: old PDF messages on vendor chats → catalogues (read inline) ─────────────────
          case 'pdf': {
            const rows = (await db.execute(sql`
              select p.id as vendor_id, m.id as message_id, m.metadata->>'storageKey' as storage_key,
                     m.metadata->>'mediaUrl' as media_url, m.metadata->>'fileName' as file_name, m.metadata->>'mimeType' as mime_type
              from vendor_profiles p
              join leads l on l.id = p.lead_id and l.deleted_at is null
              join messages m on m.conversation_id = l.conversation_id
              where p.organization_id = ${org} and p.status <> 'removed' and p.merged_into_id is null
                and m.sender_type = 'customer' and m.is_internal = false and m.deleted_at is null
                and (
                  lower(coalesce(m.metadata->>'mimeType', '')) like '%pdf%'
                  or coalesce(m.metadata->>'fileName', '') ~* '\\.pdf$'
                  or coalesce(m.metadata->>'storageKey', '') ~* '\\.pdf$'
                )
                and (coalesce(m.metadata->>'storageKey', '') <> '' or coalesce(m.metadata->>'mediaUrl', '') ~* '^https?://')
                and not exists (select 1 from vendor_catalogues vc where vc.vendor_id = p.id and vc.source_ref = m.id::text)
              order by m.created_at
              limit ${lim}
            `)) as unknown as Array<{
              vendor_id: string;
              message_id: string;
              storage_key: string | null;
              media_url: string | null;
              file_name: string | null;
              mime_type: string | null;
            }>;
            const est = rows.length * EST_PAGES_PER_PDF * COST.pdfPage;
            estTotal += est;
            const pages = await vendors.remainingDailyBudget(org, 'pages');
            console.log(`[pdf] ${rows.length} PDF(s) to read — ~${usd(est)} (assumes ~${EST_PAGES_PER_PDF} pages each); daily page limit left today: ${pages}.`);
            if (args.dryRun) break;
            let i = 0;
            let read = 0;
            const readVendors = new Set<string>();
            for (const r of rows) {
              if (stopRequested) break;
              try {
                const view = await catalogues.createFromRef(
                  org,
                  r.vendor_id,
                  {
                    storageKey: r.storage_key || undefined,
                    url: r.media_url && /^https?:\/\//i.test(r.media_url) ? r.media_url : undefined,
                    mediaType: 'document',
                    messageId: r.message_id,
                    fileName: r.file_name,
                    mimeType: r.mime_type || 'application/pdf',
                  },
                  { source: 'chat', sourceRef: r.message_id },
                );
                if (view && (await takeBack(`vendor-catalogue-${view.id}`))) {
                  const outcome = await catalogues.readCatalogue(org, view.id);
                  if (outcome === 'spend_cap') throw new SpendCapStop(`pdf (message ${r.message_id})`);
                  if (outcome === 'done') {
                    read++;
                    readVendors.add(r.vendor_id);
                  }
                }
              } catch (err) {
                if (err instanceof SpendCapStop) throw err;
                if (isSpendCapError(err)) throw new SpendCapStop(`pdf (message ${r.message_id})`);
                console.warn(`  [pdf] message ${r.message_id}: ${(err as Error)?.message || err}`);
              }
              progress('pdf', ++i, rows.length);
            }
            console.log(`[pdf] read ${read} catalogue(s). Failed ones (e.g. daily page limit) can be retried on the vendor page.`);
            // The reads asked for a re-profile: take those jobs back and do them here, once.
            await dropQueuedProfileJobs(org);
            let reprofiled = 0;
            for (const vendorId of readVendors) {
              if (stopRequested) break;
              try {
                await profiler.profileVendor(org, vendorId, { force: true });
                reprofiled++;
              } catch (err) {
                if (isSpendCapError(err)) throw new SpendCapStop(`profile after pdf (vendor ${vendorId})`);
                console.warn(`  [pdf] re-profile ${vendorId}: ${(err as Error)?.message || err}`);
              }
            }
            if (readVendors.size) console.log(`[pdf] re-profiled ${reprofiled} vendor(s) with a new catalogue.`);
            break;
          }
        }
      }
    } catch (err) {
      // Whatever the steps queued before stopping is profiled by the next run, not twice by prod.
      await dropQueuedProfileJobs(org);
      if (err instanceof SpendCapStop) {
        console.log(`\nStopped at the AI spend cap during ${err.message}. Raise the cap or wait for it to reset, then run the same command again — finished rows are skipped.`);
        stopRequested = true;
      } else {
        throw err;
      }
    }
    if (args.dryRun) console.log(`Estimated AI cost for this org: ~${usd(estTotal)} (nothing written).`);
  }

  if (stopRequested) console.log('\nStopped. Run the same command again to resume; finished rows are skipped.');
  await app.close();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
