import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { randomInt } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import {
  metaAudienceMembers,
  metaAudiences,
  metaAudienceSyncs,
  type MetaAudienceKind,
  type MetaAudienceState,
} from '../../core/database/schema/meta_audiences.js';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import { metaGraphVersion } from '../evolution/providers/meta-cloud-env.js';
import { rowsOf, withOrg } from '../sales/sales-db.util.js';
import { setConnectionMetaKey } from './meta-ads-metadata.util.js';
import { MetaGraphError } from './meta-ads-graph.client.js';
import {
  AUDIENCE_SCHEMA,
  EXCLUSION_PART_TEXT,
  META_MIN_LOOKALIKE_SOURCE,
  MIN_SEED_PEOPLE,
  NEVER_UPLOAD_TEXT,
  VALUE_SCHEMA,
  batches,
  buildLists,
  buildPeople,
  diffMembers,
  graphMajor,
  identifierCoverage,
  identifierRow,
  lookalikeDecision,
  lookalikeSpec,
  pickCountries,
  pickMethod,
  readAudienceSettings,
  rowHash,
  settingsPatch,
  switchState,
  type AudienceLists,
  type AudiencePerson,
  type AudienceSettings,
  type MemberRow,
  type SeedList,
} from './meta-audiences.rules.js';
import {
  loadAudienceLeads,
  loadAudienceSales,
  loadNeverUploadPhones,
  mainCurrency,
} from './meta-audiences.data.js';

export {
  readAudienceSettings,
  type AudienceSettings,
} from './meta-audiences.rules.js';

const TICK_MS = 60 * 60 * 1000;
const SYNC_EVERY_MS = 24 * 60 * 60 * 1000;
const LOCK_SECONDS = 2 * 60 * 60;
export const EXCLUSION_KEY = 'exclusion';
const lalKey = (seedKey: string) => `lal:${seedKey}`;
const DAY = 86400_000;

export type AudienceTrigger = 'daily' | 'owner' | 'mcp' | 'dry_run';

/** One planned audience in a dry run / sync: what the rule picks and what would change on Meta. */
export interface AudiencePlan {
  key: string;
  kind: MetaAudienceKind;
  name: string;
  rule: string;
  valueBased: boolean;
  people: number;
  minimum: number;
  state: MetaAudienceState;
  stateText: string;
  onMeta: boolean;
  wouldAdd: number;
  wouldRemove: number;
  identifiers: Record<string, number>;
  /** Lookalike only. */
  lookalike?: {
    source: string;
    action: 'none' | 'create' | 'recreate';
    reason: string;
    ratio: number;
    countries: string[];
  };
}

export interface AudienceDryRun {
  generatedAt: string;
  switchState: 'on' | 'off' | 'never_set';
  currency: string;
  people: number;
  keptOut: Array<{ reason: string; text: string; people: number }>;
  junkDroppedFromSeeds: number;
  exclusionParts: Array<{ part: string; text: string; people: number }>;
  countries: {
    chosen: string[];
    byCountry: Record<string, number>;
    source: 'settings' | 'data';
    onAdSet: boolean;
  };
  audiences: AudiencePlan[];
}

type Conn = {
  act: string;
  token: string;
  metadata: Record<string, any>;
  settings: AudienceSettings;
};

/** Plain words for the Meta errors an owner can act on. */
export function audienceErrorText(err: unknown): string {
  const e = err as MetaGraphError;
  if (e?.subcode === 1870090 || /terms not accepted/i.test(e?.message ?? ''))
    return "Accept Meta's Custom Audience terms for this ad account first (Ads Manager → Audiences → Create a customer list shows the terms).";
  if (e?.subcode === 1870145)
    return 'Meta is still updating this audience from the last sync. It is tried again on the next sync.';
  if (e?.subcode === 1870158)
    return 'The upload took longer than Meta allows (90 minutes). It is tried again on the next sync.';
  return (e?.message || String(err)).slice(0, 300);
}

/**
 * CRM → Meta audiences (package M2). Seeds from real buyers (sales ledger, with value), qualified leads and
 * visitors (lead funnel), optionally per product family and customer type; one exclusion list (customers,
 * recently lost, junk, people already chatting); lookalikes from the buyer-value, buyer and qualified seeds
 * in the countries the business sells to. Opted-out, blocked, vendor, staff and test contacts are never sent.
 *
 * Only SHA-256 hashes leave Leadhood (EXTERN_ID is our own hash of the person). Sync is add / remove of the
 * difference (or Meta's replace for audiences used by active ad sets), idempotent and resumable: each batch
 * Meta accepted is written to `meta_audience_members` straight away. Switched off = no Graph call at all.
 * README-audiences.md has the rules and Meta's documented behaviour.
 */
@Injectable()
export class MetaAudiencesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MetaAudiencesService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly http: HttpService,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ───────────────────────────── connection + graph ─────────────────────────────

  private async metadataOf(organizationId: string) {
    const [c] = await this.db
      .select({
        adAccountId: metaAdsConnections.adAccountId,
        accessToken: metaAdsConnections.accessToken,
        metadata: metaAdsConnections.metadata,
      })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    return c ?? null;
  }

  private async connection(organizationId: string): Promise<Conn | null> {
    const c = await this.metadataOf(organizationId);
    const token = c
      ? ((await this.tokens?.tokenOr(organizationId, 'ads', c.accessToken)) ??
        c.accessToken)
      : null;
    if (!c?.adAccountId || !token) return null;
    const act = c.adAccountId.startsWith('act_')
      ? c.adAccountId
      : `act_${c.adAccountId}`;
    const metadata = c.metadata ?? {};
    return {
      act,
      token,
      metadata,
      settings: readAudienceSettings(metadata.audiences),
    };
  }

  private async graph(
    method: 'GET' | 'POST',
    path: string,
    token: string,
    params: Record<string, unknown> = {},
    body?: unknown,
  ) {
    const url = `https://graph.facebook.com/${metaGraphVersion()}/${path.replace(/^\//, '')}`;
    try {
      const res =
        method === 'GET'
          ? await lastValueFrom(
              this.http.get(url, {
                params: { ...params, access_token: token },
              }),
            )
          : await lastValueFrom(
              this.http.post(url, body ?? params, {
                params: { ...(body ? params : {}), access_token: token },
              }),
            );
      return (res as { data: any }).data;
    } catch (err: any) {
      throw MetaGraphError.from(
        err?.response?.data ?? {
          error: { message: err?.message ?? String(err) },
        },
      );
    }
  }

  // ───────────────────────────── settings + status ─────────────────────────────

  async updateSettings(
    organizationId: string,
    patch: unknown,
    actorUserId?: string | null,
  ) {
    const c = await this.metadataOf(organizationId);
    if (!c)
      throw new BadRequestException(
        'Connect Meta Ads first (Settings → Meta Ads)',
      );
    const raw = (c.metadata ?? {}).audiences ?? {};
    const given = settingsPatch(patch);
    const next: Record<string, unknown> = {
      ...readAudienceSettings({ ...raw, ...given }),
    };
    // Keep when and by whom the switch was set, so the page can say it plainly.
    if (given.enabled !== undefined && given.enabled !== raw.enabled) {
      next.switchedAt = new Date().toISOString();
      next.switchedBy = actorUserId ?? null;
    } else {
      next.switchedAt = raw.switchedAt ?? null;
      next.switchedBy = raw.switchedBy ?? null;
    }
    if (given.enabled === undefined && raw.enabled === undefined)
      delete next.enabled;
    await setConnectionMetaKey(this.db, organizationId, 'audiences', next);
    return this.status(organizationId);
  }

  /** Settings, the switch as saved, every audience with its rule / size / match / last sync / ad sets, last runs. */
  async status(organizationId: string) {
    const c = await this.metadataOf(organizationId);
    const metadata = (c?.metadata ?? {}) || {};
    const settings = readAudienceSettings(metadata.audiences);
    const [rows, runs] = await withOrg<[any[], any[]]>(
      this.db,
      organizationId,
      async (tx) => [
        await tx
          .select()
          .from(metaAudiences)
          .where(eq(metaAudiences.organizationId, organizationId)),
        await tx
          .select()
          .from(metaAudienceSyncs)
          .where(eq(metaAudienceSyncs.organizationId, organizationId))
          .orderBy(desc(metaAudienceSyncs.startedAt))
          .limit(10),
      ],
    );
    const order = (k: string) =>
      k === 'exclusion' ? 99 : k.startsWith('lal:') ? 50 : 0;
    return {
      connected: Boolean(c?.adAccountId),
      settings,
      switchState: switchState(metadata.audiences),
      switchedAt: (metadata.audiences?.switchedAt as string) ?? null,
      minimums: {
        seed: MIN_SEED_PEOPLE,
        lookalikeSource: META_MIN_LOOKALIKE_SOURCE,
      },
      lookalikeCountriesOnAdSet: graphMajor(metaGraphVersion()) >= 27,
      audiences: [...rows]
        .sort(
          (a: any, b: any) =>
            order(a.key) - order(b.key) || a.key.localeCompare(b.key),
        )
        .map((r: any) => ({
          key: r.key,
          kind: r.kind,
          name: r.name,
          rule: r.spec?.rule ?? null,
          valueBased: r.isValueBased,
          state: r.state,
          people: r.peopleCount,
          uploaded: r.uploadedCount,
          metaAudienceId: r.metaAudienceId,
          lastReceived: r.lastReceived,
          lastInvalid: r.lastInvalid,
          approxLower: r.approxLower,
          approxUpper: r.approxUpper,
          /** Meta's lower size estimate ÷ people sent: Meta's own estimate, not an exact match rate. */
          matchRate:
            r.approxLower != null && r.approxLower > 0 && r.uploadedCount > 0
              ? Math.min(1, r.approxLower / r.uploadedCount)
              : null,
          metaStatus: r.metaStatus,
          usedIn: r.usedIn,
          spec: r.spec,
          previousIds: r.previousIds,
          lastError: r.lastError,
          lastSyncedAt: r.lastSyncedAt,
        })),
      runs: runs.map((r: any) => ({
        id: r.id,
        trigger: r.trigger,
        dryRun: r.dryRun,
        status: r.status,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        error: r.error,
        summary: r.summary,
      })),
    };
  }

  // ───────────────────────────── lists ─────────────────────────────

  /** Who each list would hold now (no Graph call). */
  async computeLists(
    organizationId: string,
    settings: AudienceSettings,
    now = new Date(),
  ) {
    const since = new Date(now.getTime() - settings.buyerDays * DAY);
    const [leads, sales, never] = await Promise.all([
      loadAudienceLeads(this.db, organizationId),
      loadAudienceSales(this.db, organizationId, since),
      loadNeverUploadPhones(this.db, organizationId),
    ]);
    const currency = mainCurrency(sales);
    const { people } = buildPeople(organizationId, leads, sales, never, {
      currency,
      valueIncludesEstimated: settings.valueIncludesEstimated,
      buyerSince: since,
    });
    return {
      lists: buildLists(people, settings, now),
      currency,
      people: people.length,
    };
  }

  private desiredRows(
    people: AudiencePerson[],
    valueBased: boolean,
  ): MemberRow[] {
    return people.map((p) => {
      const payload = identifierRow(p, valueBased);
      return { personHash: p.personHash, rowHash: rowHash(payload), payload };
    });
  }

  private async currentMembers(
    organizationId: string,
    audienceKey: string,
  ): Promise<MemberRow[]> {
    return withOrg<MemberRow[]>(this.db, organizationId, async (tx) =>
      (
        await tx
          .select({
            personHash: metaAudienceMembers.personHash,
            rowHash: metaAudienceMembers.rowHash,
            payload: metaAudienceMembers.payload,
          })
          .from(metaAudienceMembers)
          .where(
            and(
              eq(metaAudienceMembers.organizationId, organizationId),
              eq(metaAudienceMembers.audienceKey, audienceKey),
            ),
          )
      ).map((m: any) => ({
        personHash: m.personHash,
        rowHash: m.rowHash,
        payload: m.payload,
      })),
    );
  }

  private async rowsByKey(organizationId: string) {
    const rows = await withOrg<any[]>(this.db, organizationId, (tx) =>
      tx
        .select()
        .from(metaAudiences)
        .where(eq(metaAudiences.organizationId, organizationId)),
    );
    return new Map<string, any>(rows.map((r: any) => [r.key, r]));
  }

  private async saveAudience(
    organizationId: string,
    key: string,
    values: Record<string, unknown>,
  ) {
    await withOrg(this.db, organizationId, (tx) =>
      tx
        .insert(metaAudiences)
        .values({
          organizationId,
          key,
          kind: (values.kind as MetaAudienceKind) ?? 'seed',
          ...values,
          updatedAt: new Date(),
        } as any)
        .onConflictDoUpdate({
          target: [metaAudiences.organizationId, metaAudiences.key],
          set: { ...values, updatedAt: new Date() } as any,
        }),
    );
  }

  /** The plan for every audience: sizes, what would be added / removed, lookalike actions. */
  private async plan(
    organizationId: string,
    settings: AudienceSettings,
    lists: AudienceLists,
  ) {
    const existing = await this.rowsByKey(organizationId);
    const plans: Array<
      AudiencePlan & {
        desired: MemberRow[];
        current: MemberRow[];
        seed?: SeedList;
      }
    > = [];
    const consider = async (
      key: string,
      kind: MetaAudienceKind,
      name: string,
      rule: string,
      people: AudiencePerson[],
      valueBased: boolean,
      minimum: number,
      seed?: SeedList,
    ) => {
      const row = existing.get(key);
      const desired = this.desiredRows(people, valueBased);
      const current = await this.currentMembers(organizationId, key);
      const onMeta = Boolean(row?.metaAudienceId);
      const small = people.length < minimum;
      const { add, remove } =
        small && !onMeta
          ? { add: [], remove: [] }
          : diffMembers(desired, current);
      plans.push({
        key,
        kind,
        name,
        rule,
        valueBased,
        people: people.length,
        minimum,
        state: small && !onMeta ? 'too_small' : onMeta ? 'active' : 'ready',
        stateText: small
          ? `Too small yet: ${people.length} of ${minimum} people`
          : `${people.length} people`,
        onMeta,
        wouldAdd: add.length,
        wouldRemove: remove.length,
        identifiers: identifierCoverage(desired.map((d) => d.payload)),
        desired,
        current,
        seed,
      });
    };
    for (const s of lists.seeds)
      await consider(
        s.key,
        'seed',
        `Leadhood · ${s.name}`,
        s.rule,
        s.people,
        s.valueBased,
        MIN_SEED_PEOPLE,
        s,
      );
    // Seeds switched off that are still on Meta: emptied, so nobody stays there without a rule.
    for (const [key, row] of existing) {
      if (
        row.kind === 'seed' &&
        !lists.seeds.some((s) => s.key === key) &&
        row.metaAudienceId
      )
        await consider(
          key,
          'seed',
          row.name ?? key,
          'Switched off: everyone is removed from Meta',
          [],
          row.isValueBased,
          0,
        );
    }
    await consider(
      EXCLUSION_KEY,
      'exclusion',
      'Leadhood · Exclude (customers, lost, junk, chatting)',
      lists.exclusion.rule,
      lists.exclusion.people,
      false,
      1,
    );

    const allSeedPeople =
      lists.seeds.find((s) => s.key === 'qualified')?.people ??
      lists.seeds.flatMap((s) => s.people);
    const countries = pickCountries(allSeedPeople, settings.lookalikeCountries);
    for (const s of lists.seeds.filter((x) => x.lookalike)) {
      const key = lalKey(s.key);
      const row = existing.get(key);
      const seedRow = existing.get(s.key);
      const seedPlan = plans.find((p) => p.key === s.key)!;
      const seedOnMetaAfter =
        seedRow?.metaAudienceId || seedPlan.state === 'ready'
          ? seedPlan.people
          : 0;
      const decision = lookalikeDecision({
        exists: Boolean(row?.metaAudienceId),
        seedPeople: s.people.length,
        seedOnMeta: seedOnMetaAfter,
        countries: countries.countries,
        prevSpec: row?.spec ?? null,
        ratio: settings.lookalikeRatio,
        seedSizeAtCreation: row?.seedSizeAtCreation ?? null,
        changedSinceCreation:
          (row?.changedSinceCreation ?? 0) +
          seedPlan.wouldAdd +
          seedPlan.wouldRemove,
        usedByActiveAdSet: ((row?.usedIn as any[]) ?? []).some(
          (a) => a.status === 'ACTIVE',
        ),
        recreateChangePct: settings.recreateChangePct,
      });
      const pct = Math.round(settings.lookalikeRatio * 100);
      plans.push({
        key,
        kind: 'lookalike',
        name: `Leadhood · Lookalike ${pct}% · ${s.name}${countries.countries.length ? ` (${countries.countries.join(', ')})` : ''}`,
        rule: `${s.valueBased ? 'Value-based lookalike' : 'Lookalike'}: the ${pct}% of people in ${countries.countries.join(', ') || 'the chosen countries'} most like "${s.name}"`,
        valueBased: s.valueBased,
        people: s.people.length,
        minimum: META_MIN_LOOKALIKE_SOURCE,
        state: row?.metaAudienceId
          ? 'active'
          : decision.action === 'create'
            ? 'ready'
            : 'too_small',
        stateText: decision.reason,
        onMeta: Boolean(row?.metaAudienceId),
        wouldAdd: 0,
        wouldRemove: 0,
        identifiers: {},
        lookalike: {
          source: s.key,
          action: decision.action,
          reason: decision.reason,
          ratio: settings.lookalikeRatio,
          countries: countries.countries,
        },
        desired: [],
        current: [],
      });
    }
    return { plans, countries };
  }

  private dryRunOf(
    settings: AudienceSettings,
    raw: unknown,
    lists: AudienceLists,
    currency: string,
    people: number,
    plans: Array<
      AudiencePlan & { desired?: unknown; current?: unknown; seed?: unknown }
    >,
    countries: ReturnType<typeof pickCountries>,
  ): AudienceDryRun {
    return {
      generatedAt: new Date().toISOString(),
      switchState: switchState(raw),
      currency,
      people,
      keptOut: Object.entries(lists.keptOut).map(([reason, n]) => ({
        reason,
        text: NEVER_UPLOAD_TEXT[reason as keyof typeof NEVER_UPLOAD_TEXT],
        people: n,
      })),
      junkDroppedFromSeeds: lists.junkDroppedFromSeeds,
      exclusionParts: Object.entries(lists.exclusion.parts).map(
        ([part, n]) => ({
          part,
          text: EXCLUSION_PART_TEXT[part as keyof typeof EXCLUSION_PART_TEXT],
          people: n,
        }),
      ),
      countries: {
        chosen: countries.countries,
        byCountry: countries.byCountry,
        source: countries.source,
        onAdSet: graphMajor(metaGraphVersion()) >= 27,
      },
      audiences: plans.map(({ desired: _d, current: _c, seed: _s, ...p }) => p),
    };
  }

  /**
   * Exactly how many people each audience would get, and what would be added / removed on Meta. No Graph
   * call, works with audiences switched off. Saves the counts so the page shows them.
   */
  async dryRun(
    organizationId: string,
    trigger: AudienceTrigger = 'dry_run',
  ): Promise<AudienceDryRun> {
    const c = await this.metadataOf(organizationId);
    const raw = (c?.metadata ?? {}).audiences;
    const settings = readAudienceSettings(raw);
    const { lists, currency, people } = await this.computeLists(
      organizationId,
      settings,
    );
    const { plans, countries } = await this.plan(
      organizationId,
      settings,
      lists,
    );
    const out = this.dryRunOf(
      settings,
      raw,
      lists,
      currency,
      people,
      plans,
      countries,
    );
    for (const p of plans) {
      await this.saveAudience(organizationId, p.key, {
        kind: p.kind,
        name: p.name,
        isValueBased: p.valueBased,
        peopleCount: p.people,
        ...(p.onMeta ? {} : { state: p.state }),
        spec: {
          ...((await this.rowsByKey(organizationId)).get(p.key)?.spec ?? {}),
          rule: p.rule,
        },
        sourceKey: p.lookalike?.source ?? null,
      });
    }
    await withOrg(this.db, organizationId, (tx) =>
      tx.insert(metaAudienceSyncs).values({
        organizationId,
        trigger,
        dryRun: true,
        status: 'done',
        summary: this.summaryOf(out),
        finishedAt: new Date(),
      } as any),
    );
    return out;
  }

  private summaryOf(r: AudienceDryRun) {
    return {
      people: r.people,
      keptOut: r.keptOut,
      exclusionParts: r.exclusionParts,
      countries: r.countries.chosen,
      audiences: r.audiences.map((a) => ({
        key: a.key,
        people: a.people,
        state: a.state,
        wouldAdd: a.wouldAdd,
        wouldRemove: a.wouldRemove,
        lookalike: a.lookalike?.action,
      })),
    };
  }

  // ───────────────────────────── sync ─────────────────────────────

  /**
   * Sends the difference to Meta. Refused while audiences are switched off (no Graph call). One sync per
   * org at a time (Redis lock). Each audience is synced on its own: one failure does not stop the others.
   */
  async syncNow(organizationId: string, trigger: AudienceTrigger = 'owner') {
    const conn = await this.connection(organizationId);
    if (!conn)
      throw new BadRequestException(
        'Connect Meta Ads first (Settings → Meta Ads)',
      );
    if (!conn.settings.enabled)
      throw new BadRequestException(
        'Switch Meta audiences on first. Nothing is sent to Meta while they are off.',
      );
    const lockKey = `meta:audiences:sync:${organizationId}`;
    const locked = await this.redis
      .setIfNotExists(lockKey, String(process.pid), LOCK_SECONDS)
      .catch(() => true);
    if (!locked)
      throw new BadRequestException(
        'A sync for these audiences is already running.',
      );
    const [run] = await withOrg<Array<{ id: string }>>(
      this.db,
      organizationId,
      (tx) =>
        tx
          .insert(metaAudienceSyncs)
          .values({
            organizationId,
            trigger,
            dryRun: false,
            status: 'running',
          } as any)
          .returning({ id: metaAudienceSyncs.id }),
    );
    let report: AudienceDryRun | null = null;
    const results: Array<{
      key: string;
      added: number;
      removed: number;
      method?: string;
      error?: string;
      lookalike?: string;
    }> = [];
    try {
      const { lists, currency, people } = await this.computeLists(
        organizationId,
        conn.settings,
      );
      const { plans, countries } = await this.plan(
        organizationId,
        conn.settings,
        lists,
      );
      report = this.dryRunOf(
        conn.settings,
        conn.metadata.audiences,
        lists,
        currency,
        people,
        plans,
        countries,
      );
      for (const p of plans.filter((x) => x.kind !== 'lookalike'))
        results.push(await this.syncList(organizationId, conn, p));
      for (const p of plans.filter((x) => x.kind === 'lookalike'))
        results.push(await this.syncLookalike(organizationId, conn, p, plans));
      await this.refreshMeta(organizationId, conn);
      await this.writeLegacyState(organizationId);
      await withOrg(this.db, organizationId, (tx) =>
        tx
          .update(metaAudienceSyncs)
          .set({
            status: 'done',
            finishedAt: new Date(),
            summary: { ...this.summaryOf(report!), results },
          } as any)
          .where(
            and(
              eq(metaAudienceSyncs.id, run.id),
              eq(metaAudienceSyncs.organizationId, organizationId),
            ),
          ),
      );
    } catch (err) {
      await withOrg(this.db, organizationId, (tx) =>
        tx
          .update(metaAudienceSyncs)
          .set({
            status: 'failed',
            finishedAt: new Date(),
            error: audienceErrorText(err),
            summary: { results },
          } as any)
          .where(
            and(
              eq(metaAudienceSyncs.id, run.id),
              eq(metaAudienceSyncs.organizationId, organizationId),
            ),
          ),
      );
      throw err;
    } finally {
      await this.redis.del(lockKey).catch(() => undefined);
    }
    return this.status(organizationId);
  }

  private async ensureOnMeta(
    conn: Conn,
    p: AudiencePlan,
    row: any,
  ): Promise<string> {
    if (row?.metaAudienceId) {
      const ok = await this.graph('GET', row.metaAudienceId, conn.token, {
        fields: 'id',
      })
        .then(() => true)
        .catch(() => false);
      if (ok) return row.metaAudienceId;
    }
    const created = await this.graph(
      'POST',
      `${conn.act}/customaudiences`,
      conn.token,
      {
        name: p.name,
        description: `${p.rule}. Synced by Leadhood.`.slice(0, 500),
        subtype: 'CUSTOM',
        customer_file_source: 'USER_PROVIDED_ONLY',
        ...(p.valueBased ? { is_value_based: 1 } : {}),
      },
    );
    return String(created.id);
  }

  private async adSetsUsing(conn: Conn, audienceId: string) {
    const r = await this.graph('GET', `${audienceId}/adsets`, conn.token, {
      fields: 'name,effective_status',
      limit: 50,
    }).catch(() => null);
    return ((r?.data as any[]) ?? []).map((a) => ({
      id: String(a.id),
      name: String(a.name ?? a.id),
      status: (a.effective_status as string) ?? null,
    }));
  }

  private async syncList(
    organizationId: string,
    conn: Conn,
    p: AudiencePlan & { desired: MemberRow[]; current: MemberRow[] },
  ) {
    const existing = (await this.rowsByKey(organizationId)).get(p.key);
    const base = {
      kind: p.kind,
      name: p.name,
      isValueBased: p.valueBased,
      peopleCount: p.people,
      spec: { ...(existing?.spec ?? {}), rule: p.rule },
    };
    if (p.state === 'too_small') {
      await this.saveAudience(organizationId, p.key, {
        ...base,
        state: 'too_small',
        lastError: null,
      });
      return { key: p.key, added: 0, removed: 0 };
    }
    const { add } = diffMembers(p.desired, p.current);
    if (!existing?.metaAudienceId && !add.length) {
      await this.saveAudience(organizationId, p.key, {
        ...base,
        state: 'ready',
      });
      return { key: p.key, added: 0, removed: 0 };
    }
    try {
      const metaId = await this.ensureOnMeta(conn, p, existing);
      const createdNow = metaId !== existing?.metaAudienceId;
      await this.saveAudience(organizationId, p.key, {
        ...base,
        metaAudienceId: metaId,
        state: 'active',
        ...(createdNow
          ? { createdOnMetaAt: new Date(), uploadedCount: 0 }
          : {}),
      });
      // A new Meta audience starts empty, whatever our table says.
      let current = p.current;
      if (createdNow && current.length) {
        await this.deleteMembers(
          organizationId,
          p.key,
          current.map((m) => m.personHash),
        );
        current = [];
      }
      const usedIn = createdNow ? [] : await this.adSetsUsing(conn, metaId);
      // An empty list cannot be a replace (Meta needs at least one row): removing everyone is add / remove.
      const method = p.desired.length
        ? pickMethod(
            conn.settings.syncMethod,
            usedIn.some((a) => a.status === 'ACTIVE'),
            p.valueBased,
          )
        : 'incremental';
      const diff = diffMembers(p.desired, current);
      const schema = p.valueBased ? [...VALUE_SCHEMA] : [...AUDIENCE_SCHEMA];
      let received = 0;
      let invalid = 0;
      const count = (r: any) => {
        received += Number(r?.num_received ?? 0);
        invalid += Number(r?.num_invalid_entries ?? 0);
      };
      if (method === 'replace' && (diff.add.length || diff.remove.length)) {
        // Meta swaps the whole list in one session; our table is rewritten only once Meta took the last batch.
        const sessionId = randomInt(1, 2 ** 31 - 1);
        const parts = batches(p.desired);
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          count(
            await this.graph(
              'POST',
              `${metaId}/usersreplace`,
              conn.token,
              {},
              {
                session: {
                  session_id: sessionId,
                  batch_seq: i + 1,
                  last_batch_flag: i === parts.length - 1,
                  estimated_num_total: p.desired.length,
                },
                payload: { schema, data: part.map((m) => m.payload) },
              },
            ),
          );
        }
        await this.replaceMembers(organizationId, p.key, p.desired);
      } else {
        const sessionId = randomInt(1, 2 ** 31 - 1);
        const removeParts = batches(diff.remove);
        for (let i = 0; i < removeParts.length; i++) {
          count(
            await this.graph(
              'POST',
              `${metaId}/users`,
              conn.token,
              { method: 'DELETE' },
              {
                session: {
                  session_id: sessionId,
                  batch_seq: i + 1,
                  last_batch_flag: i === removeParts.length - 1,
                },
                payload: { schema, data: removeParts[i].map((m) => m.payload) },
              },
            ),
          );
          await this.deleteMembers(
            organizationId,
            p.key,
            removeParts[i].map((m) => m.personHash),
          );
        }
        const addSession = randomInt(1, 2 ** 31 - 1);
        const addParts = batches(diff.add);
        for (let i = 0; i < addParts.length; i++) {
          count(
            await this.graph(
              'POST',
              `${metaId}/users`,
              conn.token,
              {},
              {
                session: {
                  session_id: addSession,
                  batch_seq: i + 1,
                  last_batch_flag: i === addParts.length - 1,
                  estimated_num_total: diff.add.length,
                },
                payload: { schema, data: addParts[i].map((m) => m.payload) },
              },
            ),
          );
          await this.upsertMembers(organizationId, p.key, addParts[i]);
        }
      }
      const uploaded = (await this.currentMembers(organizationId, p.key))
        .length;
      await this.saveAudience(organizationId, p.key, {
        ...base,
        metaAudienceId: metaId,
        state: 'active',
        uploadedCount: uploaded,
        usedIn,
        ...(diff.add.length || diff.remove.length
          ? { lastReceived: received, lastInvalid: invalid }
          : {}),
        lastError: null,
        lastSyncedAt: new Date(),
      });
      // Lookalikes of this seed: count how much their source moved since they were made.
      if (diff.add.length || diff.remove.length) {
        await withOrg(this.db, organizationId, (tx) =>
          tx
            .update(metaAudiences)
            .set({
              changedSinceCreation: sql`${metaAudiences.changedSinceCreation} + ${diff.add.length + diff.remove.length}`,
            })
            .where(
              and(
                eq(metaAudiences.organizationId, organizationId),
                eq(metaAudiences.key, lalKey(p.key)),
              ),
            ),
        );
      }
      return {
        key: p.key,
        added: diff.add.length,
        removed: diff.remove.length,
        method,
      };
    } catch (err) {
      const msg = audienceErrorText(err);
      await this.saveAudience(organizationId, p.key, {
        ...base,
        state: 'error',
        lastError: msg,
        lastSyncedAt: new Date(),
      });
      return { key: p.key, added: 0, removed: 0, error: msg };
    }
  }

  private async syncLookalike(
    organizationId: string,
    conn: Conn,
    p: AudiencePlan,
    plans: AudiencePlan[],
  ) {
    const rows = await this.rowsByKey(organizationId);
    const row = rows.get(p.key);
    const seedRow = rows.get(p.lookalike!.source);
    const seedPlan = plans.find((x) => x.key === p.lookalike!.source);
    const base = {
      kind: 'lookalike' as const,
      name: p.name,
      isValueBased: p.valueBased,
      peopleCount: p.people,
      sourceKey: p.lookalike!.source,
    };
    // Decide again with what is on Meta now (the seed may have just been made).
    const decision = lookalikeDecision({
      exists: Boolean(row?.metaAudienceId),
      seedPeople: seedPlan?.people ?? 0,
      seedOnMeta: seedRow?.metaAudienceId ? (seedRow.uploadedCount ?? 0) : 0,
      countries: p.lookalike!.countries,
      prevSpec: row?.spec ?? null,
      ratio: p.lookalike!.ratio,
      seedSizeAtCreation: row?.seedSizeAtCreation ?? null,
      changedSinceCreation: row?.changedSinceCreation ?? 0,
      usedByActiveAdSet: ((row?.usedIn as any[]) ?? []).some(
        (a) => a.status === 'ACTIVE',
      ),
      recreateChangePct: conn.settings.recreateChangePct,
    });
    const spec = {
      ratio: p.lookalike!.ratio,
      countries: p.lookalike!.countries,
      rule: p.rule,
      reason: decision.reason,
    };
    if (decision.action === 'none' || !seedRow?.metaAudienceId) {
      await this.saveAudience(organizationId, p.key, {
        ...base,
        state: row?.metaAudienceId ? 'active' : 'too_small',
        spec: { ...(row?.spec ?? {}), rule: p.rule, reason: decision.reason },
      });
      return { key: p.key, added: 0, removed: 0, lookalike: 'none' };
    }
    try {
      const created = await this.graph(
        'POST',
        `${conn.act}/customaudiences`,
        conn.token,
        {
          name: p.name,
          subtype: 'LOOKALIKE',
          origin_audience_id: seedRow.metaAudienceId,
          lookalike_spec: lookalikeSpec(
            p.lookalike!.ratio,
            p.lookalike!.countries,
            metaGraphVersion(),
          ),
        },
      );
      const previous = row?.metaAudienceId
        ? [
            ...((row.previousIds as any[]) ?? []),
            {
              id: row.metaAudienceId,
              replacedAt: new Date().toISOString(),
              reason: decision.reason,
            },
          ].slice(-10)
        : (row?.previousIds ?? []);
      await this.saveAudience(organizationId, p.key, {
        ...base,
        metaAudienceId: String(created.id),
        state: 'active',
        spec,
        seedSizeAtCreation: seedRow.uploadedCount ?? p.people,
        changedSinceCreation: 0,
        previousIds: previous,
        usedIn: [],
        createdOnMetaAt: new Date(),
        lastError: null,
        lastSyncedAt: new Date(),
      });
      return { key: p.key, added: 0, removed: 0, lookalike: decision.action };
    } catch (err) {
      // Often "the source audience is still being processed": tried again on the next sync.
      const msg = audienceErrorText(err);
      await this.saveAudience(organizationId, p.key, {
        ...base,
        state: row?.metaAudienceId ? 'active' : 'error',
        lastError: msg,
        lastSyncedAt: new Date(),
      });
      return { key: p.key, added: 0, removed: 0, error: msg };
    }
  }

  /** Meta's size estimate, status and the ad sets using each audience. */
  private async refreshMeta(organizationId: string, conn: Conn) {
    const rows = await this.rowsByKey(organizationId);
    for (const r of rows.values()) {
      if (!r.metaAudienceId) continue;
      const m = await this.graph('GET', r.metaAudienceId, conn.token, {
        fields:
          'approximate_count_lower_bound,approximate_count_upper_bound,operation_status,delivery_status,time_updated',
      }).catch(() => null);
      const usedIn = await this.adSetsUsing(conn, r.metaAudienceId);
      if (!m) continue;
      await this.saveAudience(organizationId, r.key, {
        kind: r.kind,
        approxLower:
          Number.isFinite(Number(m.approximate_count_lower_bound)) &&
          Number(m.approximate_count_lower_bound) >= 0
            ? Number(m.approximate_count_lower_bound)
            : null,
        approxUpper:
          Number.isFinite(Number(m.approximate_count_upper_bound)) &&
          Number(m.approximate_count_upper_bound) >= 0
            ? Number(m.approximate_count_upper_bound)
            : null,
        metaStatus: {
          operation: m.operation_status ?? null,
          delivery: m.delivery_status ?? null,
          timeUpdated: m.time_updated ?? null,
        },
        usedIn,
      });
    }
  }

  /**
   * The keys the campaign builder and boosts read today (`metadata.audienceState`): seed = qualified leads
   * (buyers included, the closest to the old "customers + hot leads"), lookalike = the best lookalike on Meta,
   * exclusion = the exclusion list.
   */
  private async writeLegacyState(organizationId: string) {
    const rows = await this.rowsByKey(organizationId);
    const live = (k: string) =>
      rows.get(k)?.metaAudienceId ? rows.get(k) : null;
    const seed = live('qualified') ?? live('buyers');
    const lal =
      live('lal:buyers_value') ?? live('lal:buyers') ?? live('lal:qualified');
    const ex = live(EXCLUSION_KEY);
    await setConnectionMetaKey(this.db, organizationId, 'audienceState', {
      seedId: seed?.metaAudienceId ?? null,
      seedSent: seed?.uploadedCount ?? 0,
      lookalikeId: lal?.metaAudienceId ?? null,
      exclusionId: ex?.metaAudienceId ?? null,
      exclusionSent: ex?.uploadedCount ?? 0,
      lastSyncAt: new Date().toISOString(),
      lastError: null,
      version: 2,
    });
  }

  // ───────────────────────────── members table ─────────────────────────────

  private async upsertMembers(
    organizationId: string,
    key: string,
    rows: MemberRow[],
  ) {
    for (const part of batches(rows, 1000)) {
      if (!part.length) continue;
      await withOrg(this.db, organizationId, (tx) =>
        tx
          .insert(metaAudienceMembers)
          .values(
            part.map((m) => ({
              organizationId,
              audienceKey: key,
              personHash: m.personHash,
              rowHash: m.rowHash,
              payload: m.payload,
            })),
          )
          .onConflictDoUpdate({
            target: [
              metaAudienceMembers.organizationId,
              metaAudienceMembers.audienceKey,
              metaAudienceMembers.personHash,
            ],
            set: {
              rowHash: sql`excluded.row_hash`,
              payload: sql`excluded.payload`,
              addedAt: new Date(),
            },
          }),
      );
    }
  }

  private async deleteMembers(
    organizationId: string,
    key: string,
    personHashes: string[],
  ) {
    for (const part of batches(personHashes, 1000)) {
      if (!part.length) continue;
      await withOrg(this.db, organizationId, (tx) =>
        tx
          .delete(metaAudienceMembers)
          .where(
            and(
              eq(metaAudienceMembers.organizationId, organizationId),
              eq(metaAudienceMembers.audienceKey, key),
              inArray(metaAudienceMembers.personHash, part),
            ),
          ),
      );
    }
  }

  private async replaceMembers(
    organizationId: string,
    key: string,
    rows: MemberRow[],
  ) {
    await withOrg(this.db, organizationId, (tx) =>
      tx
        .delete(metaAudienceMembers)
        .where(
          and(
            eq(metaAudienceMembers.organizationId, organizationId),
            eq(metaAudienceMembers.audienceKey, key),
          ),
        ),
    );
    await this.upsertMembers(organizationId, key, rows);
  }

  // ───────────────────────────── for campaigns (M1) and boosts ─────────────────────────────

  /**
   * The audiences a new campaign can use (package M1 calls this; it does not read the tables). Only
   * audiences on Meta are listed. `exclusionId` should go on every campaign: exclusions win over seeds.
   * From Graph v27 a lookalike carries no country, so `lookalikeCountries` go into the ad set's geo.
   */
  async campaignAudiences(organizationId: string) {
    const c = await this.metadataOf(organizationId);
    const raw = (c?.metadata ?? {}).audiences;
    const enabled = readAudienceSettings(raw).enabled;
    const rows = enabled
      ? [...(await this.rowsByKey(organizationId)).values()]
      : [];
    const live = rows.filter((r) => r.metaAudienceId && r.state === 'active');
    const ex = live.find((r) => r.key === EXCLUSION_KEY);
    const lal = live.find((r) => r.kind === 'lookalike');
    return {
      enabled,
      switchState: switchState(raw),
      include: live
        .filter((r) => r.kind !== 'exclusion')
        .map((r) => ({
          key: r.key,
          kind: r.kind as 'seed' | 'lookalike',
          name: r.name as string,
          id: r.metaAudienceId as string,
          people: r.uploadedCount as number,
          approxLower: r.approxLower as number | null,
          valueBased: r.isValueBased as boolean,
        })),
      exclusionId:
        ex && ex.uploadedCount > 0 ? (ex.metaAudienceId as string) : null,
      lookalikeCountries: (lal?.spec?.countries as string[]) ?? [],
      lookalikeCountriesOnAdSet: graphMajor(metaGraphVersion()) >= 27,
    };
  }

  /**
   * Targeting fragment for a new campaign: the chosen audiences (by key) and, unless `excludeCrm` is false,
   * the exclusion list. Unknown or not-yet-made keys are left out and listed in `missing`.
   */
  async targetingFor(
    organizationId: string,
    includeKeys: string[],
    excludeCrm = true,
  ) {
    const a = await this.campaignAudiences(organizationId);
    const chosen = a.include.filter((x) => includeKeys.includes(x.key));
    return {
      custom_audiences: chosen.map((x) => ({ id: x.id })),
      excluded_custom_audiences:
        excludeCrm && a.exclusionId ? [{ id: a.exclusionId }] : [],
      missing: includeKeys.filter((k) => !chosen.some((x) => x.key === k)),
    };
  }

  /** The exclusion audience id, for boosts (null when audiences are off or it is empty). */
  async exclusionAudienceId(organizationId: string): Promise<string | null> {
    return (await this.campaignAudiences(organizationId)).exclusionId;
  }

  /**
   * Adds the exclusion audience to every ACTIVE ad set in the ad account (owner's click).
   * Meta may restart an ad set's learning when its targeting changes; the page says so first.
   */
  async excludeInActiveAdSets(organizationId: string) {
    const conn = await this.connection(organizationId);
    if (!conn)
      throw new BadRequestException(
        'Connect Meta Ads first (Settings → Meta Ads)',
      );
    if (!conn.settings.enabled)
      throw new BadRequestException(
        'Switch Meta audiences on first. Nothing is sent to Meta while they are off.',
      );
    const exclusionId = await this.exclusionAudienceId(organizationId);
    if (!exclusionId) throw new BadRequestException('Sync the audiences first');
    const sets = await this.graph('GET', `${conn.act}/adsets`, conn.token, {
      fields: 'name,targeting,effective_status',
      effective_status: JSON.stringify(['ACTIVE']),
      limit: 100,
    });
    const done: string[] = [];
    const skipped: string[] = [];
    const failed: { name: string; error: string }[] = [];
    for (const a of sets.data ?? []) {
      const t = a.targeting ?? {};
      const excluded: { id: string }[] = t.excluded_custom_audiences ?? [];
      if (excluded.some((x) => x.id === exclusionId)) {
        skipped.push(a.name);
        continue;
      }
      try {
        await this.graph('POST', a.id, conn.token, {
          targeting: {
            ...t,
            excluded_custom_audiences: [
              ...excluded.map((x) => ({ id: x.id })),
              { id: exclusionId },
            ],
          },
        });
        done.push(a.name);
      } catch (err) {
        failed.push({ name: a.name, error: audienceErrorText(err) });
      }
    }
    return { added: done, alreadyThere: skipped, failed };
  }

  // ───────────────────────────── daily job ─────────────────────────────

  /** Hourly: every org whose owner switched audiences on and whose last sync is a day old. */
  async tick(): Promise<void> {
    const claimed = await this.redis
      .setIfNotExists(
        'meta:audiences:tick',
        String(process.pid),
        TICK_MS / 1000 - 60,
      )
      .catch(() => false);
    if (!claimed) return;
    const rows = rowsOf<{ id: string; last: string | null }>(
      await this.db.execute(sql`
        select organization_id::text as id, metadata->'audienceState'->>'lastSyncAt' as last
        from meta_ads_connections where metadata->'audiences'->>'enabled' = 'true'
      `),
    );
    for (const r of rows) {
      if (r.last && Date.now() - new Date(r.last).getTime() < SYNC_EVERY_MS)
        continue;
      await this.syncNow(r.id, 'daily').catch((err) =>
        this.logger.warn(
          `Audience sync failed for ${r.id}: ${audienceErrorText(err)}`,
        ),
      );
    }
  }
}
