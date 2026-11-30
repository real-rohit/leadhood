/**
 * F6: one reviewed "switch everything on" run for every workspace (owner, 2026-11-25): AI training,
 * reflector, move chooser, episodes + morning list, sales ledger (auto-Won), sale linking and values,
 * clean data, follow-ups v3, and for workspaces with a connected Meta account the Meta engine
 * (mode apply; propose-only until a ceiling is set), creative learning, audiences, goal proposals and
 * the pixel in "ask the visitor first" mode. Every change goes through the module's own settings
 * service, acting as the workspace owner. Spend caps, ceilings and run budgets are never touched.
 * Plan rules: lib/enable-all-plan.util.ts (unit-tested).
 *
 * Since the F6 widening also: experience ledger, customer file + buyer mind, truth cards (switch
 * only), product search v2 + photo / voice / video, Meta signals (sale Purchases with value) where
 * the Conversions API is connected. Listed, never changed: chat brain v3 mode, policy gate, catalog
 * knowledge, Bot review, search teaching.
 *
 * Usage (inside the prod backend container, from /app):
 *   DISABLE_BACKGROUND_WORKERS=true node dist/src/scripts/enable-all-modules.js                 # dry run (default)
 *   DISABLE_BACKGROUND_WORKERS=true node dist/src/scripts/enable-all-modules.js --org <id>      # one workspace
 *   DISABLE_BACKGROUND_WORKERS=true node dist/src/scripts/enable-all-modules.js --apply         # backup, then write
 *   DISABLE_BACKGROUND_WORKERS=true node dist/src/scripts/enable-all-modules.js --undo <table>  # restore from backup
 * Options: --skip-goals (apply: do not make the first Meta goal proposals, which read the ad account).
 *
 * --apply writes the backup table org_settings_backup_enable_all_<yyyymmdd> first (organizations.settings,
 * meta_ads_connections.metadata, meta_creative_settings, site_pixel_settings of every workspace in scope),
 * then applies, then prints the undo command. Undo puts back exactly the keys this run may write
 * (other settings changed since are kept). Other backend processes pick the change up within 30 s.
 */
import './lib/backfill-env.js';
import dotenv from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import { clearOrgModulesCache } from '../shared/utils/org-modules-gate.util.js';
import { withOrg, rowsOf } from '../modules/sales/sales-db.util.js';
import { OrgModulesService } from '../modules/admin/org-modules.service.js';
import { ReflectorSettingsService } from '../modules/learning/reflector/reflector-settings.service.js';
import { MoveChooserSettingsService } from '../modules/learning/bandit/move-chooser-settings.service.js';
import { EpisodeSettingsService } from '../modules/episodes/episode-settings.service.js';
import { SalesSettingsService } from '../modules/sales/sales-settings.service.js';
import { SaleLinkingSettingsService } from '../modules/sales/linking/linking-settings.service.js';
import { SalesValueService } from '../modules/sales/value/sales-value.service.js';
import { DqSettingsService } from '../modules/data-quality/dq-settings.service.js';
import { FollowupsV3SettingsService } from '../modules/followups/context-v3/followups-v3-settings.service.js';
import { MetaEngineService } from '../modules/meta-engine/meta-engine.service.js';
import { CreativeLearningService } from '../modules/meta-ads/creative-learning/creative-learning.service.js';
import { MetaAudiencesService } from '../modules/meta-ads/meta-audiences.service.js';
import { MetaGoalsService } from '../modules/meta-ads-manager/meta-goals.service.js';
import { SitePixelService } from '../modules/sites/pixel/site-pixel.service.js';
import { MetaTokenService } from '../modules/meta-connection/meta-token.service.js';
import { LedgerSettingsService } from '../modules/ledger/ledger-settings.service.js';
import { MemorySettingsService } from '../modules/memory/memory-settings.service.js';
import { TruthCardService } from '../modules/products/truth-card/truth-card.service.js';
import { DiscoveryV2Service } from '../modules/products/discovery-v2/discovery-v2.service.js';
import { DiscoveryMediaService } from '../modules/products/discovery-v2/media/discovery-media.service.js';
import { MetaCapiService } from '../modules/meta-ads/meta-capi.service.js';
import {
  backupTableName,
  buildOrgPlan,
  formatPlan,
  isBackupTableName,
  restoreMetaMetadata,
  restoreOrgSettings,
  type BackupRow,
  type OrgPlan,
  type OrgSnapshot,
  type Step,
} from './lib/enable-all-plan.util.js';

dotenv.config({ quiet: true });

interface Args {
  mode: 'dry' | 'apply' | 'undo';
  org: string | null;
  undoTable: string | null;
  skipGoals: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { mode: 'dry', org: null, undoTable: null, skipGoals: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--apply') a.mode = 'apply';
    else if (k === '--dry-run') a.mode = 'dry';
    else if (k === '--org') a.org = argv[++i] ?? null;
    else if (k === '--undo') {
      a.mode = 'undo';
      a.undoTable = argv[++i] ?? null;
    } else if (k === '--skip-goals') a.skipGoals = true;
    else throw new Error(`Unknown option ${k}`);
  }
  if (a.org && !/^[0-9a-f-]{36}$/i.test(a.org)) throw new Error('--org needs a workspace id');
  if (a.mode === 'undo' && (!a.undoTable || !isBackupTableName(a.undoTable)))
    throw new Error('--undo needs a table named org_settings_backup_enable_all_<yyyymmdd>');
  return a;
}

type Db = DatabaseService['db'];

async function count(db: Db, q: ReturnType<typeof sql>): Promise<number> {
  try {
    const r = rowsOf<{ n: number | string }>(await db.execute(q));
    return Number(r[0]?.n ?? 0) || 0;
  } catch {
    return 0;
  }
}

async function snapshots(
  db: Db,
  onlyOrg: string | null,
  adsToken: (org: string) => Promise<boolean>,
): Promise<OrgSnapshot[]> {
  const orgs = rowsOf<{ id: string; slug: string | null; settings: Record<string, unknown> | null }>(
    await db.execute(
      onlyOrg
        ? sql`select id, slug, settings from organizations where deleted_at is null and id = ${onlyOrg}`
        : sql`select id, slug, settings from organizations where deleted_at is null order by created_at`,
    ),
  );
  const out: OrgSnapshot[] = [];
  for (const o of orgs) {
    const owner = rowsOf<{ user_id: string }>(
      await db.execute(sql`select user_id from organization_memberships
        where organization_id = ${o.id} and role = 'owner' order by created_at limit 1`),
    )[0];
    const meta = rowsOf<any>(
      await db.execute(sql`select status, ad_account_id, page_id, (access_token is not null and access_token <> '') as has_token, metadata
        from meta_ads_connections where organization_id = ${o.id} limit 1`),
    )[0];
    // Both tables have row-level security: read them as the workspace.
    const [creative, pixel] = await withOrg(db, o.id, async (tx) => {
      const c = rowsOf<any>(await tx.execute(sql`select settings from meta_creative_settings where organization_id = ${o.id}`))[0];
      const p = rowsOf<any>(await tx.execute(sql`select settings from site_pixel_settings where organization_id = ${o.id}`))[0];
      return [c?.settings ?? null, p?.settings ?? null] as const;
    });
    const ads = await withOrg(db, o.id, (tx) =>
      count(tx, sql`select count(*) as n from meta_ad_creatives where organization_id = ${o.id}`),
    ).catch(() => 0);
    // Old column or the unified Meta sign-in (MetaTokenService decides, no Graph call).
    const hasToken = meta ? !!meta.has_token || (await adsToken(o.id).catch(() => false)) : false;
    const id = o.id;
    out.push({
      id,
      name: o.slug || id,
      settings: o.settings ?? {},
      ownerUserId: owner?.user_id ?? null,
      meta: meta
        ? { status: meta.status ?? null, adAccountId: meta.ad_account_id ?? null, pageId: meta.page_id ?? null, hasToken, metadata: meta.metadata ?? {} }
        : null,
      creativeSettings: creative,
      pixelSettings: pixel,
      volume: {
        chatsPerDay:
          (await count(db, sql`select count(distinct conversation_id) as n from messages
            where organization_id = ${id} and sender_type = 'customer' and created_at > now() - interval '7 days'`)) / 7,
        textsPerDay:
          (await count(db, sql`select count(*) as n from lead_activities
            where organization_id = ${id} and created_at > now() - interval '7 days'`)) / 7,
        newLeadsPerDay:
          (await count(db, sql`select count(*) as n from leads
            where organization_id = ${id} and created_at > now() - interval '7 days'`)) / 7,
        salesPerDay: (await withOrg(db, id, (tx) =>
          count(tx, sql`select count(*) as n from sales where organization_id = ${id} and created_at > now() - interval '30 days'`),
        ).catch(() => 0)) / 30,
        followupsPerDay:
          (await count(db, sql`select count(*) as n from lead_followups
            where organization_id = ${id} and due_at > now() - interval '7 days' and due_at <= now()`)) / 7,
        ads,
        mediaPerDay:
          (await count(db, sql`select count(*) as n from messages
            where organization_id = ${id} and sender_type = 'customer' and created_at > now() - interval '7 days'
            and metadata->>'mediaType' in ('image', 'audio', 'video')`)) / 7,
      },
    });
  }
  return out;
}

// ───────────────────────────── backup ─────────────────────────────

async function pickBackupTable(db: Db): Promise<string> {
  const base = backupTableName(new Date());
  for (let i = 1; i < 50; i++) {
    const name = i === 1 ? base : `${base}_${i}`;
    const exists = rowsOf<{ t: string | null }>(await db.execute(sql`select to_regclass(${name}) as t`))[0]?.t;
    if (!exists) return name;
  }
  throw new Error('Too many backup tables today');
}

async function writeBackup(db: Db, table: string, snaps: OrgSnapshot[]) {
  const t = sql.identifier(table);
  await db.execute(sql`create table ${t} (
    id serial primary key,
    organization_id uuid not null,
    kind text not null,
    data jsonb,
    backed_up_at timestamptz not null default now()
  )`);
  const rows: BackupRow[] = [];
  for (const s of snaps) {
    rows.push({ organizationId: s.id, kind: 'org_settings', data: s.settings });
    if (s.meta) rows.push({ organizationId: s.id, kind: 'meta_metadata', data: s.meta.metadata });
    rows.push({ organizationId: s.id, kind: 'creative_settings', data: s.creativeSettings });
    rows.push({ organizationId: s.id, kind: 'pixel_settings', data: s.pixelSettings });
  }
  for (const r of rows)
    await db.execute(
      sql`insert into ${t} (organization_id, kind, data) values (${r.organizationId}, ${r.kind}, ${r.data === null ? null : JSON.stringify(r.data)}::jsonb)`,
    );
  return rows.length;
}

// ───────────────────────────── apply ─────────────────────────────

interface Services {
  modules: OrgModulesService;
  reflector: ReflectorSettingsService;
  moveChooser: MoveChooserSettingsService;
  episodes: EpisodeSettingsService;
  sales: SalesSettingsService;
  linking: SaleLinkingSettingsService;
  value: SalesValueService;
  dq: DqSettingsService;
  followups: FollowupsV3SettingsService;
  ledger: LedgerSettingsService;
  memory: MemorySettingsService;
  truthCards: TruthCardService;
  discoveryV2: DiscoveryV2Service;
  discoveryMedia: DiscoveryMediaService;
  capi: MetaCapiService;
  engine: MetaEngineService;
  creative: CreativeLearningService;
  audiences: MetaAudiencesService;
  goals: MetaGoalsService;
  pixel: SitePixelService;
}

async function applyStep(svc: Services, p: OrgPlan, step: Step, opts: Args): Promise<string> {
  const org = p.orgId;
  const owner = p.ownerUserId;
  const person = { organizationId: org, userId: owner, role: 'owner', kind: 'owner' as const, via: 'cli' as const };
  const web = { userId: owner, role: 'owner', source: 'web' as const };
  const patch = step.patch as any;
  switch (step.area) {
    case 'modules':
      await svc.modules.update(org, patch);
      return 'ok';
    case 'reflector':
      await svc.reflector.update(person, patch);
      return 'ok';
    case 'moveChooser':
      await svc.moveChooser.update(person, patch);
      return 'ok';
    case 'episodes':
      await svc.episodes.update(org, 'owner', patch);
      return 'ok';
    case 'sales':
      await svc.sales.update(org, 'owner', patch);
      return 'ok';
    case 'salesLinking':
      await svc.linking.update(org, 'owner', patch);
      return 'ok';
    case 'salesValue':
      await svc.value.updateSettings(org, 'owner', patch);
      return 'ok';
    case 'dataQuality':
      await svc.dq.update(org, 'owner', patch);
      return 'ok';
    case 'ledger':
      await svc.ledger.update(org, 'owner', patch);
      return 'ok';
    case 'customerFile':
      await svc.memory.update(org, 'owner', patch);
      return 'ok';
    case 'truthCards':
      await svc.truthCards.updateSettings(org, { userId: owner, role: 'owner', via: 'system' }, patch);
      return 'ok';
    case 'discoveryV2':
      await svc.discoveryV2.updateSettings(org, patch);
      return 'ok';
    case 'discoveryMedia':
      await svc.discoveryMedia.updateSettings(org, { userId: owner, role: 'owner', via: 'system' }, patch);
      return 'ok';
    case 'capiSignals':
      await svc.capi.updateSettings(org, patch);
      return 'ok';
    case 'followupsV3':
      await svc.followups.update(org, 'owner', patch);
      return 'ok';
    case 'metaEngine':
      await svc.engine.updateSettings(org, web, patch);
      return 'ok';
    case 'metaCreative':
      await svc.creative.updateSettings(org, web, patch);
      return 'ok';
    case 'metaAudiences':
      await svc.audiences.updateSettings(org, patch, owner);
      return 'ok';
    case 'metaGoals': {
      if (opts.skipGoals) return 'skipped (--skip-goals)';
      const r: any = await svc.goals.migration(org, { refresh: true });
      return `ok (${(r?.proposals ?? []).length} open goal proposals)`;
    }
    case 'pixel':
      await svc.pixel.updateSettings({ organizationId: org, userId: owner, role: 'owner' }, patch);
      return 'ok';
  }
}

// ───────────────────────────── undo ─────────────────────────────

async function undo(db: Db, table: string, onlyOrg: string | null) {
  const t = sql.identifier(table);
  // Each backup holds the state right before its own run: the first one of a series is "before F6".
  const all = rowsOf<{ tablename: string }>(
    await db.execute(sql`select tablename from pg_tables where tablename like 'org_settings_backup_enable_all_%' order by tablename`),
  ).map((r) => r.tablename);
  const older = all.filter((n) => n < table);
  if (older.length)
    console.log(`Note: older backup(s) exist (${older.join(', ')}). To get back to before the first run, undo with ${older[0]} instead.`);
  const rows = rowsOf<{ organization_id: string; kind: BackupRow['kind']; data: Record<string, unknown> | null }>(
    await db.execute(
      onlyOrg
        ? sql`select organization_id, kind, data from ${t} where organization_id = ${onlyOrg} order by id`
        : sql`select organization_id, kind, data from ${t} order by id`,
    ),
  );
  if (!rows.length) throw new Error(`${table} has no rows${onlyOrg ? ' for this workspace' : ''}`);
  let n = 0;
  for (const r of rows) {
    const org = r.organization_id;
    if (r.kind === 'org_settings') {
      const now = rowsOf<{ settings: Record<string, unknown> | null }>(
        await db.execute(sql`select settings from organizations where id = ${org}`),
      )[0]?.settings;
      const next = restoreOrgSettings(now ?? {}, r.data ?? {});
      await db.execute(sql`update organizations set settings = ${JSON.stringify(next)}::jsonb, updated_at = now() where id = ${org}`);
      clearOrgModulesCache(org);
    } else if (r.kind === 'meta_metadata') {
      const now = rowsOf<{ metadata: Record<string, unknown> | null }>(
        await db.execute(sql`select metadata from meta_ads_connections where organization_id = ${org}`),
      )[0];
      if (!now) continue;
      const next = restoreMetaMetadata(now.metadata ?? {}, r.data ?? {});
      await db.execute(sql`update meta_ads_connections set metadata = ${JSON.stringify(next)}::jsonb, updated_at = now() where organization_id = ${org}`);
    } else {
      const tbl = sql.identifier(r.kind === 'creative_settings' ? 'meta_creative_settings' : 'site_pixel_settings');
      await withOrg(db, org, async (tx) => {
        if (r.data === null) await tx.execute(sql`delete from ${tbl} where organization_id = ${org}`);
        else
          await tx.execute(sql`update ${tbl} set settings = ${JSON.stringify(r.data)}::jsonb, updated_at = now() where organization_id = ${org}`);
      });
    }
    n++;
  }
  console.log(`Restored ${n} rows from ${table}. Other backend processes pick it up within 30 s.`);
}

// ───────────────────────────── main ─────────────────────────────

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true')
    throw new Error('Run with DISABLE_BACKGROUND_WORKERS=true');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const db = app.get(DatabaseService).db;
    if (args.mode === 'undo') {
      await undo(db, args.undoTable!, args.org);
      return;
    }
    const tokens = app.get(MetaTokenService, { strict: false });
    const snaps = await snapshots(db, args.org, async (org) => !!(await tokens.get(org, 'ads'))?.token);
    const plans = snaps.map((s) => buildOrgPlan(s));
    console.log(`F6 enable-all — ${args.mode === 'apply' ? 'APPLY' : 'DRY RUN (nothing written)'} — ${plans.length} workspaces\n`);
    for (const p of plans) console.log(formatPlan(p) + '\n');
    const total = plans.reduce((a, p) => a + p.usdPerDay, 0);
    // Setting changes only: the one-off goal refresh alone is no reason for a backup or a re-run.
    const changes = plans.reduce((a, p) => a + p.steps.filter((x) => x.changes.length).length, 0);
    console.log(`Total: ${changes} setting groups to change, est. AI cost ≈ $${total.toFixed(2)}/day across all workspaces (inside each workspace's own spend cap).`);
    if (args.mode !== 'apply') {
      console.log('\nDry run only. Re-run with --apply to back up and write.');
      return;
    }
    if (!changes) {
      console.log('\nNothing to change: no backup written.');
      return;
    }
    const svc: Services = {
      modules: app.get(OrgModulesService, { strict: false }),
      reflector: app.get(ReflectorSettingsService, { strict: false }),
      moveChooser: app.get(MoveChooserSettingsService, { strict: false }),
      episodes: app.get(EpisodeSettingsService, { strict: false }),
      sales: app.get(SalesSettingsService, { strict: false }),
      linking: app.get(SaleLinkingSettingsService, { strict: false }),
      value: app.get(SalesValueService, { strict: false }),
      dq: app.get(DqSettingsService, { strict: false }),
      followups: app.get(FollowupsV3SettingsService, { strict: false }),
      ledger: app.get(LedgerSettingsService, { strict: false }),
      memory: app.get(MemorySettingsService, { strict: false }),
      truthCards: app.get(TruthCardService, { strict: false }),
      discoveryV2: app.get(DiscoveryV2Service, { strict: false }),
      discoveryMedia: app.get(DiscoveryMediaService, { strict: false }),
      capi: app.get(MetaCapiService, { strict: false }),
      engine: app.get(MetaEngineService, { strict: false }),
      creative: app.get(CreativeLearningService, { strict: false }),
      audiences: app.get(MetaAudiencesService, { strict: false }),
      goals: app.get(MetaGoalsService, { strict: false }),
      pixel: app.get(SitePixelService, { strict: false }),
    };
    const table = await pickBackupTable(db);
    const backed = await writeBackup(db, table, snaps);
    console.log(`\nBackup: ${backed} rows in ${table}`);
    let failed = 0;
    for (const p of plans) {
      for (const step of p.steps) {
        try {
          const r = await applyStep(svc, p, step, args);
          console.log(`  ${p.name} [${step.area}] ${r}`);
        } catch (err) {
          failed++;
          console.log(`  ${p.name} [${step.area}] FAILED: ${(err as Error).message}`);
        }
      }
    }
    console.log(`\nDone (${failed} failed).`);
    console.log(`Undo: DISABLE_BACKGROUND_WORKERS=true node dist/src/scripts/enable-all-modules.js --undo ${table}${args.org ? ` --org ${args.org}` : ''}`);
  } finally {
    await app.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
