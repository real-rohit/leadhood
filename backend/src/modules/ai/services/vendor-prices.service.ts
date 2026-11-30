import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { platformSettings } from '../../../core/database/schema/platform_settings.js';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import {
  vendorAccountSnapshots,
  vendorLivePrices,
  type VendorAccountSnapshot,
  type VendorLivePrice,
} from '../../../core/database/schema/vendor_prices.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { VIDEO_MODEL_SPECS } from '../../video-studio/providers/price-table.js';
import { TTS_MODEL_TABLE } from '../../video-studio/tts/tts-price-table.js';
import { AiPlatformService } from './ai-platform.service.js';
import { AiOnboardingCostsService } from './ai-onboarding-costs.service.js';
import { claudeTableRatesFor } from '../utils/claude-pricing.util.js';
import { geminiTableRatesFor } from '../utils/gemini-pricing.util.js';
import { GEMINI_EMBEDDING_2_PRICE_PER_M, GEMINI_EMBEDDING_MODEL } from '../utils/multimodal-embedding.util.js';
import { mediaPriceOverride, tableMediaPriceFor, type MediaPrice } from '../utils/ai-credits.util.js';
import type { MediaVendor } from '../utils/ai-platform.util.js';
import {
  DEFAULT_VENDOR_PRICE_POLICY,
  apiPriceKey,
  isApiPriceVendor,
  livePriceCacheInfo,
  livePriceKey,
  normalizeModelId,
  setLivePrices,
  type LivePriceEntry,
  type LivePriceKind,
  type LiveVendor,
  type VendorPricePolicy,
} from '../utils/vendor-price-overlay.util.js';
import {
  LITELLM_PRICES_URL,
  MANUAL_PRICE_VENDORS,
  OPENROUTER_MODELS_URL,
  VENDOR_PRICE_SYNC_SETTING_KEY,
  combineFeeds,
  evaluatePriceRow,
  guessPriceKind,
  isPriceCheckStale,
  parseLiteLlmPrices,
  parseOpenRouterPrices,
  priceAlertFingerprint,
  rowsToAlert,
  vendorPriceAlertText,
  type AlertRow,
  type FeedPrice,
} from '../utils/vendor-price-feeds.util.js';
import {
  ACCOUNT_CHECK_METHOD,
  ACCOUNT_VENDORS,
  ACCOUNT_VENDOR_LABELS,
  DEFAULT_RECONCILE_POLICY,
  ELEVENLABS_MODELS_URL,
  ELEVENLABS_SUBSCRIPTION_URL,
  FAL_PRICING_URL,
  FAL_USAGE_URL,
  KLING_COSTS_URL,
  LUMA_CREDITS_URL,
  RECONCILE_ALERT_STATUSES,
  RUNWAY_API_URL,
  RUNWAY_API_VERSION,
  RUNWAY_USD_PER_CREDIT,
  accountAlertDue,
  balanceDrop,
  baselineUnitsPerUsd,
  elevenLabsCreditsUsed,
  elevenLabsRates,
  expectedElevenLabsCredits,
  falLiveRates,
  impliedRates,
  klingJwt,
  parseElevenLabsModels,
  parseElevenLabsSubscription,
  parseFalPricing,
  parseFalUsage,
  parseKlingCosts,
  parseLumaCredits,
  parseRunwayOrganization,
  parseRunwayUsage,
  reconcileAlertLine,
  reconcileVendorSpend,
  sumLoggedSpend,
  vendorAccountAlertText,
  type AccountAlert,
  type AccountVendor,
  type FalPrice,
  type LoggedSpend,
  type ReconcilePolicy,
} from '../utils/vendor-account-apis.util.js';

/** Cache reload from the table on every replica. */
const RELOAD_MS = 30 * 60_000;
/** A sync is due this long after the last good one (daily job). */
const SYNC_EVERY_MS = 23 * 3600_000;
/** After a failed sync, try again this much later. */
const RETRY_AFTER_MS = 3 * 3600_000;
const LOCK_KEY = 'ai:vendor-prices:sync:lock';
const LOCK_TTL_S = 10 * 60;
/** Models used in this window are the ones we fetch prices for. */
const USED_WINDOW_DAYS = 60;
/** Stale "check this price" reminder: at most once a week. */
const STALE_ALERT_EVERY_MS = 7 * 24 * 3600_000;
const FETCH_TIMEOUT_MS = 60_000;

type SourceResult = { ok: boolean; models: number; error?: string; at: string };
/** One vendor price API or account check in the last sync (never the key). */
type VendorApiResult = { ok: boolean; at: string; models?: number; error?: string; skipped?: string };
type SyncState = {
  lastRunAt?: string;
  lastOkAt?: string;
  sources?: Record<string, SourceResult>;
  staleAlertedAt?: string;
  /** Price APIs (fal, elevenlabs). */
  vendorApis?: Record<string, VendorApiResult>;
  /** Balance / usage checks per vendor. */
  accounts?: Record<string, VendorApiResult>;
};

/** One account check's reading, before it is compared and stored. */
type AccountReading = {
  windowFrom: Date | null;
  windowTo: Date;
  balance?: number | null;
  balanceUnit?: string | null;
  vendorUsd?: number | null;
  vendorUnits?: number | null;
  vendorUnit?: string | null;
  expectedUnits?: number | null;
  noWindow?: boolean;
  detail?: Record<string, unknown>;
  policy?: Partial<ReconcilePolicy>;
};

/** A vendor-API price that answered this recently stands in for the "check the price page" reminder. */
const API_COVERS_MS = 3 * 24 * 3600_000;
/** fal / Runway usage windows: the last 7 whole UTC days. */
const USAGE_WINDOW_DAYS = 7;
/** Same "real cost higher" alert for a vendor: at most once a week. */
const ACCOUNT_ALERT_EVERY_MS = 7 * 24 * 3600_000;
const VENDOR_API_TIMEOUT_MS = 30_000;

type UsedModel = { vendor: LiveVendor; model: string; kind: LivePriceKind };

export type VendorPriceReviewAction = 'approve' | 'verified' | 'clear_approval';

/**
 * Live vendor prices (System Console → AI platform → Vendor prices; MCP get_vendor_prices,
 * refresh_vendor_prices, review_vendor_price). Every replica keeps the table in memory for the cost
 * functions (vendor-price-overlay). Once a day, where background workers run
 * (DISABLE_BACKGROUND_WORKERS / NODE_ENV=test: never), one replica fetches LiteLLM + OpenRouter for
 * the models used in the last 60 days, the vendors' own price APIs (fal pricing, ElevenLabs model
 * credit multipliers) with our platform keys, writes the rows and tells the super admins what changed.
 * The same run reads each vendor's balance / usage (fal, Runway, ElevenLabs, Luma, Kling), stores a
 * daily snapshot and compares the vendor's real charge with our ai_usage_logs for that window: a
 * vendor charging materially more than our logs is a silent price change, and the super admins hear
 * about it ("real cost higher than we charge", vendor-account-apis.util).
 */
@Injectable()
export class VendorPricesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VendorPricesService.name);
  private timer?: ReturnType<typeof setInterval>;
  private syncing = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly platform: AiPlatformService,
    private readonly onboardingCosts: AiOnboardingCostsService,
  ) {}

  private get policy(): VendorPricePolicy {
    return DEFAULT_VENDOR_PRICE_POLICY;
  }

  private get workersOn(): boolean {
    return process.env.DISABLE_BACKGROUND_WORKERS !== 'true' && process.env.NODE_ENV !== 'test';
  }

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    // Reading the table is cheap and spends nothing: every replica keeps the cache fresh.
    await this.reloadCache();
    this.timer = setInterval(() => void this.tick(), RELOAD_MS);
    this.timer.unref();
    if (this.workersOn) setTimeout(() => void this.tick(), 60_000).unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Every 30 minutes: reload the cache; where workers run, start the daily sync when it is due. */
  async tick(now = new Date()): Promise<void> {
    await this.reloadCache();
    if (!this.workersOn) return;
    try {
      const state = await this.readState();
      const lastOk = state.lastOkAt ? Date.parse(state.lastOkAt) : 0;
      const lastRun = state.lastRunAt ? Date.parse(state.lastRunAt) : 0;
      const due = now.getTime() - lastOk >= SYNC_EVERY_MS && now.getTime() - lastRun >= RETRY_AFTER_MS;
      if (!due) return;
      const lock = await this.redis.getClient().set(LOCK_KEY, '1', 'EX', LOCK_TTL_S, 'NX').catch(() => null);
      if (lock !== 'OK') return;
      await this.sync({ now });
    } catch (err: any) {
      this.logger.warn(`[VendorPrices] tick failed: ${err?.message ?? err}`);
    }
  }

  /** Table → in-memory cache. A failed read keeps what is loaded. */
  async reloadCache(): Promise<void> {
    try {
      const rows = await this.database.db.select().from(vendorLivePrices);
      setLivePrices(rows.flatMap((r) => this.toEntry(r)), this.policy);
    } catch (err: any) {
      this.logger.warn(`[VendorPrices] cache reload failed: ${err?.message ?? err}`);
    }
  }

  private toEntry(r: VendorLivePrice): LivePriceEntry[] {
    if (!r.live || !['tokens', 'embedding', 'media'].includes(r.kind)) return [];
    const vendor = r.vendor;
    // fal / ElevenLabs rows come from the vendor's own price API (media prices only).
    const apiRow = isApiPriceVendor(vendor) && r.kind === 'media';
    if (vendor !== 'claude' && vendor !== 'gemini' && !apiRow) return [];
    return [
      {
        key: r.key,
        vendor,
        model: r.model,
        kind: r.kind as LivePriceKind,
        rates: r.live,
        source: r.source || 'feed',
        fetchedAt: (r.fetchedAt ?? r.updatedAt).toISOString(),
        approved: r.approved ?? null,
      },
    ];
  }

  private async readState(): Promise<SyncState> {
    const [row] = await this.database.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, VENDOR_PRICE_SYNC_SETTING_KEY))
      .limit(1);
    return ((row?.value) ?? {});
  }

  private async writeState(state: SyncState, userId: string | null = null) {
    const value = state as Record<string, unknown>;
    await this.database.db
      .insert(platformSettings)
      .values({ key: VENDOR_PRICE_SYNC_SETTING_KEY, value, updatedBy: userId })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: userId, updatedAt: new Date() } });
  }

  /** Claude / Gemini models with usage in the last 60 days, plus the Veo models and the embedding model. */
  private async usedModels(now: Date): Promise<UsedModel[]> {
    const since = new Date(now.getTime() - USED_WINDOW_DAYS * 24 * 3600_000);
    const rows = await this.database.db
      .selectDistinct({ provider: aiUsageLogs.provider, model: aiUsageLogs.model })
      .from(aiUsageLogs)
      .where(and(gte(aiUsageLogs.createdAt, since), inArray(aiUsageLogs.provider, ['claude', 'gemini'])));
    const out = new Map<string, UsedModel>();
    const add = (vendor: LiveVendor, model: string) => {
      const m = normalizeModelId(vendor, model);
      if (!m || m === 'unknown') return;
      const key = livePriceKey(vendor, m);
      if (!out.has(key)) out.set(key, { vendor, model: m, kind: guessPriceKind(m) });
    };
    for (const r of rows) add(r.provider as LiveVendor, r.model);
    for (const spec of VIDEO_MODEL_SPECS) if (spec.provider === 'veo') add('gemini', spec.id);
    add('gemini', GEMINI_EMBEDDING_MODEL);
    return [...out.values()];
  }

  /** Our price for a model (System Console override → hardcoded default), in the feed's fields. */
  private baseFor(u: UsedModel, kind: LivePriceKind, mediaPrices: Record<string, MediaPrice>): Record<string, number> {
    if (kind === 'embedding') return { ...GEMINI_EMBEDDING_2_PRICE_PER_M };
    if (kind === 'media') {
      const row = tableMediaPriceFor(mediaPrices, u.vendor, u.model) ?? {};
      return Object.fromEntries(Object.entries(row).filter(([, v]) => typeof v === 'number'));
    }
    const r = u.vendor === 'claude' ? claudeTableRatesFor(u.model) : geminiTableRatesFor(u.model);
    return { input: r.input, output: r.output, cached: r.cached };
  }

  private async fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  /**
   * Fetch the feeds and the vendors' own price APIs, write one row per used model (and the manual
   * vendors), run the balance / usage checks, reload the cache and alert the super admins about new
   * changes. One failing source or vendor never stops the others. Public for the refresh button / MCP.
   */
  async sync(opts: { now?: Date; by?: string | null } = {}) {
    if (this.syncing) throw new BadRequestException('A price sync is already running.');
    this.syncing = true;
    const now = opts.now ?? new Date();
    const at = now.toISOString();
    const state = await this.readState().catch((): SyncState => ({}));
    state.lastRunAt = at;
    state.sources = state.sources ?? {};
    try {
      const used = await this.usedModels(now);
      const wanted = new Set(used.map((u) => livePriceKey(u.vendor, u.model)));
      const feeds: FeedPrice[][] = [];
      for (const [name, url, parse] of [
        ['litellm', LITELLM_PRICES_URL, parseLiteLlmPrices],
        ['openrouter', OPENROUTER_MODELS_URL, parseOpenRouterPrices],
      ] as const) {
        try {
          const prices = parse(await this.fetchJson(url), wanted);
          feeds.push(prices);
          state.sources[name] = { ok: true, models: prices.length, at };
        } catch (err: any) {
          state.sources[name] = { ok: false, models: 0, error: String(err?.message ?? err).slice(0, 200), at };
          this.logger.warn(`[VendorPrices] ${name} feed failed: ${err?.message ?? err}`);
        }
      }
      const feedsOk = Object.values(state.sources).some((s) => s.ok && s.at === at);
      const mediaPrices = (await this.platform.credits()).mediaPrices;
      const existing = new Map((await this.database.db.select().from(vendorLivePrices)).map((r) => [r.key, r]));
      const alertRows: AlertRow[] = [];

      if (feedsOk) {
        const live = combineFeeds(...feeds);
        for (const u of used) {
          const key = livePriceKey(u.vendor, u.model);
          const feed = live.get(key) ?? null;
          const kind = feed?.kind ?? u.kind;
          alertRows.push(
            await this.writePriceRow(existing.get(key), now, {
              key,
              vendor: u.vendor,
              model: u.model,
              kind,
              base: this.baseFor(u, kind, mediaPrices),
              live: feed?.rates ?? null,
              source: feed?.source ?? null,
              sourceModel: feed?.sourceModel ?? null,
            }),
          );
        }
        state.lastOkAt = at;
      }
      for (const m of MANUAL_PRICE_VENDORS) {
        await this.database.db
          .insert(vendorLivePrices)
          .values({ key: m.key, vendor: m.vendor, model: m.label, kind: 'manual', status: 'manual', source: 'manual', updatedAt: now })
          .onConflictDoUpdate({ target: vendorLivePrices.key, set: { model: m.label, updatedAt: now } });
      }

      // The vendors' own price APIs (fal, ElevenLabs), then the balance / usage checks.
      const elevenMultipliers = await this.syncVendorPriceApis(now, state, mediaPrices, existing, alertRows);
      const accountAlerts = await this.syncAccounts(now, state, elevenMultipliers);

      const changed = rowsToAlert(alertRows);
      const stale = await this.staleChecks(now, state);
      const staleDue = stale.length > 0 && (!state.staleAlertedAt || now.getTime() - Date.parse(state.staleAlertedAt) >= STALE_ALERT_EVERY_MS);
      const alert = vendorPriceAlertText(changed, staleDue ? stale : [], this.policy.manualMaxAgeDays);
      if (alert) {
        await this.notifySuperAdmins(alert.title, alert.content);
        for (const r of changed) {
          await this.database.db
            .update(vendorLivePrices)
            .set({ alertedFingerprint: priceAlertFingerprint(r.status, r.live), alertedAt: now })
            .where(eq(vendorLivePrices.key, r.key));
        }
        if (staleDue) state.staleAlertedAt = at;
      }
      const accountAlert = vendorAccountAlertText(accountAlerts);
      if (accountAlert) {
        await this.notifySuperAdmins(accountAlert.title, accountAlert.content);
        for (const a of accountAlerts) {
          await this.database.db.update(vendorAccountSnapshots).set({ alertedAt: now }).where(eq(vendorAccountSnapshots.id, a.id));
        }
      }
      await this.writeState(state, opts.by ?? null);
      await this.reloadCache();
      const vendorApisOk = Object.values(state.vendorApis ?? {}).some((r) => r.ok && r.at === at);
      return {
        ok: feedsOk || vendorApisOk,
        sources: state.sources,
        vendorApis: state.vendorApis ?? {},
        accounts: state.accounts ?? {},
        rows: alertRows.length,
        changed: changed.length,
        staleChecks: stale.length,
        realCostHigher: accountAlerts.length,
      };
    } catch (err) {
      await this.writeState(state, opts.by ?? null).catch(() => undefined);
      throw err;
    } finally {
      this.syncing = false;
    }
  }

  /** Write one price row under the safety rules; returns what the alert check needs. */
  private async writePriceRow(
    prev: VendorLivePrice | undefined,
    now: Date,
    row: {
      key: string;
      vendor: string;
      model: string;
      kind: string;
      base: Record<string, number>;
      live: Record<string, number> | null;
      source: string | null;
      sourceModel: string | null;
    },
  ): Promise<AlertRow> {
    const { live } = row;
    // An approval only counts for the exact numbers approved: a new live value needs a new one.
    const approved = prev?.approved && live && sameRates(prev.approved, live) ? prev.approved : null;
    const ev = evaluatePriceRow(row.base, live, approved, this.policy);
    const values = {
      key: row.key,
      vendor: row.vendor,
      model: row.model,
      kind: row.kind,
      status: ev.status,
      live,
      base: row.base,
      effective: ev.effective,
      source: row.source,
      sourceModel: row.sourceModel ? row.sourceModel.slice(0, 200) : null,
      fetchedAt: live ? now : (prev?.fetchedAt ?? null),
      approved,
      approvedBy: approved ? (prev?.approvedBy ?? null) : null,
      approvedAt: approved ? (prev?.approvedAt ?? null) : null,
      updatedAt: now,
    };
    await this.database.db.insert(vendorLivePrices).values(values).onConflictDoUpdate({ target: vendorLivePrices.key, set: values });
    return {
      key: row.key,
      model: row.model,
      vendor: row.vendor,
      status: ev.status,
      base: row.base,
      live,
      alertedFingerprint: prev?.alertedFingerprint ?? null,
    };
  }

  /** Manual vendors and used models no feed lists, whose last check is older than the policy. */
  private async staleChecks(now: Date, state: SyncState = {}): Promise<Array<{ key: string; label: string }>> {
    const rows = await this.database.db
      .select()
      .from(vendorLivePrices)
      .where(inArray(vendorLivePrices.status, ['manual', 'not_in_feed']));
    return rows
      .filter((r) => !(r.kind === 'manual' && this.priceApiCovers(r.vendor, state, now)))
      .filter((r) => isPriceCheckStale(r.lastVerifiedAt, now, this.policy.manualMaxAgeDays))
      .map((r) => ({ key: r.key, label: r.model }));
  }

  /** The vendor's price API answered in the last 3 days: no "check the price page" reminder. */
  private priceApiCovers(vendor: string, state: SyncState, now: Date): boolean {
    const r = state.vendorApis?.[vendor];
    return !!r?.ok && now.getTime() - Date.parse(r.at) <= API_COVERS_MS;
  }

  // -------------------------------------------------------------------------------------------
  // Vendor APIs (our platform keys)
  // -------------------------------------------------------------------------------------------

  /** Leadhood's own key for a vendor (System Console → AI platform, else the VENDOR_API_KEY env). Never an org key. */
  private async platformKey(vendor: AccountVendor | MediaVendor): Promise<string | null> {
    const p = await this.platform.platform().catch(() => null);
    const saved = p?.ai?.mediaKeys?.[vendor];
    if (typeof saved === 'string' && saved.trim()) return saved.trim();
    return process.env[`${vendor.toUpperCase()}_API_KEY`]?.trim() || null;
  }

  private async vendorJson(url: string, init: { method?: string; headers: Record<string, string>; body?: unknown }): Promise<unknown> {
    const headers: Record<string, string> = { accept: 'application/json', ...init.headers };
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(url, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(VENDOR_API_TIMEOUT_MS),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}`);
    }
    return res.json();
  }

  /**
   * fal model pricing and ElevenLabs model credit multipliers → vendor_live_prices rows
   * ("fal:<model id>", "elevenlabs:<model id>", source vendor_api), billed under the same safety
   * rules. Returns the ElevenLabs multipliers for the subscription check.
   */
  private async syncVendorPriceApis(
    now: Date,
    state: SyncState,
    mediaPrices: Record<string, MediaPrice>,
    existing: Map<string, VendorLivePrice>,
    alertRows: AlertRow[],
  ): Promise<Map<string, number>> {
    const at = now.toISOString();
    const apis: Record<string, VendorApiResult> = (state.vendorApis = state.vendorApis ?? {});
    const multipliers = new Map<string, number>();
    const baseOf = (vendor: string, model: string, fallback: MediaPrice): Record<string, number> => {
      const row = mediaPriceOverride(mediaPrices, vendor, model) ?? fallback;
      return Object.fromEntries(Object.entries(row).filter(([, v]) => typeof v === 'number'));
    };

    // fal.ai: GET /v1/models/pricing for every endpoint our fal models call.
    const falKey = await this.platformKey('fal');
    if (!falKey) apis.fal = { ok: false, at, skipped: 'no platform key' };
    else {
      try {
        const specs = VIDEO_MODEL_SPECS.filter((m) => m.provider === 'fal');
        const endpointsOf = (m: (typeof specs)[number]): string[] => {
          const list = Object.values(m.endpoints ?? {}).filter((e): e is string => typeof e === 'string' && !!e);
          return list.length ? [...new Set(list)] : [m.id];
        };
        const all = [...new Set(specs.flatMap(endpointsOf))];
        const byEndpoint = new Map<string, FalPrice>();
        for (let i = 0; i < all.length; i += 50) {
          const qs = all
            .slice(i, i + 50)
            .map((e) => `endpoint_id=${encodeURIComponent(e)}`)
            .join('&');
          let cursor: string | null = null;
          for (let page = 0; page < 5; page++) {
            const url = `${FAL_PRICING_URL}?${qs}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
            const parsed = parseFalPricing(await this.vendorJson(url, { headers: { Authorization: `Key ${falKey}` } }));
            for (const p of parsed.prices) byEndpoint.set(p.endpointId, p);
            cursor = parsed.nextCursor;
            if (!cursor) break;
          }
        }
        if (!byEndpoint.size) throw new Error('no prices in the answer');
        let priced = 0;
        for (const spec of specs) {
          const found = endpointsOf(spec)
            .map((e) => byEndpoint.get(e))
            .filter((p): p is FalPrice => !!p);
          const live = falLiveRates(found);
          if (live) priced++;
          const key = apiPriceKey('fal', spec.id);
          alertRows.push(
            await this.writePriceRow(existing.get(key), now, {
              key,
              vendor: 'fal',
              model: spec.id,
              kind: 'media',
              base: baseOf('fal', spec.id, { usdPerSecond: spec.usdPerSecond }),
              live,
              source: 'vendor_api',
              sourceModel: found.length ? found.map((p) => `${p.endpointId} ${p.unitPrice}/${p.unit || '?'}`).join('; ') : null,
            }),
          );
        }
        apis.fal = { ok: true, at, models: priced };
      } catch (err: any) {
        apis.fal = { ok: false, at, error: String(err?.message ?? err).slice(0, 200) };
        this.logger.warn(`[VendorPrices] fal pricing failed: ${err?.message ?? err}`);
      }
    }

    // ElevenLabs: GET /v1/models (credit multiplier per model) x the API list price per 1k credits.
    const elKey = await this.platformKey('elevenlabs');
    if (!elKey) apis.elevenlabs = { ok: false, at, skipped: 'no platform key' };
    else {
      try {
        for (const m of parseElevenLabsModels(await this.vendorJson(ELEVENLABS_MODELS_URL, { headers: { 'xi-api-key': elKey } }))) {
          multipliers.set(m.modelId, m.multiplier);
        }
        if (!multipliers.size) throw new Error('no model rates in the answer');
        let priced = 0;
        for (const model of TTS_MODEL_TABLE.elevenlabs) {
          const mult = multipliers.get(model.id);
          if (mult !== undefined) priced++;
          const key = apiPriceKey('elevenlabs', model.id);
          alertRows.push(
            await this.writePriceRow(existing.get(key), now, {
              key,
              vendor: 'elevenlabs',
              model: model.id,
              kind: 'media',
              base: baseOf('elevenlabs', model.id, { usdPer1kChars: model.usdPer1kChars }),
              live: mult !== undefined ? elevenLabsRates(mult) : null,
              source: 'vendor_api',
              sourceModel: mult !== undefined ? `${model.id} x${mult} credits a character` : null,
            }),
          );
        }
        apis.elevenlabs = { ok: true, at, models: priced };
      } catch (err: any) {
        apis.elevenlabs = { ok: false, at, error: String(err?.message ?? err).slice(0, 200) };
        this.logger.warn(`[VendorPrices] ElevenLabs models failed: ${err?.message ?? err}`);
      }
    }
    return multipliers;
  }

  /** Our ai_usage_logs spend on one vendor in [from, to), BYOK calls excluded (the org paid those). */
  async loggedSpend(vendor: string, from: Date, to: Date): Promise<LoggedSpend> {
    const m = aiUsageLogs.metadata;
    const numOf = (field: string) => sql`case when (${m}->>${field}) ~ '^[0-9]+([.][0-9]+)?$' then (${m}->>${field})::numeric else 0 end`;
    const rows = await this.database.db
      .select({
        model: aiUsageLogs.model,
        usd: sql<string>`coalesce(sum(case when ${aiUsageLogs.costEstimate} ~ '^[0-9]+([.][0-9]+)?$' then ${aiUsageLogs.costEstimate}::numeric else 0 end), 0)`,
        calls: sql<number>`count(*)::int`,
        seconds: sql<string>`coalesce(sum(${numOf('seconds')}), 0)`,
        characters: sql<string>`coalesce(sum(greatest(${numOf('chars')}, ${numOf('characters')})), 0)`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          gte(aiUsageLogs.createdAt, from),
          lt(aiUsageLogs.createdAt, to),
          sql`(${aiUsageLogs.billedBy} is null or ${aiUsageLogs.billedBy} <> 'byok')`,
          sql`(${aiUsageLogs.provider}::text = ${vendor} or ${m}->>'externalProvider' = ${vendor} or ${aiUsageLogs.model} like ${`${vendor}:%`})`,
        ),
      )
      .groupBy(aiUsageLogs.model);
    return sumLoggedSpend(vendor, rows);
  }

  /**
   * Balance / usage checks: one snapshot per vendor per UTC day, compared with our logs. Returns the
   * vendors to alert about (real cost higher than we charge, or spend we do not log).
   */
  private async syncAccounts(now: Date, state: SyncState, elevenMultipliers: Map<string, number>): Promise<AccountAlert[]> {
    const at = now.toISOString();
    const accounts: Record<string, VendorApiResult> = (state.accounts = state.accounts ?? {});
    const alerts: AccountAlert[] = [];
    for (const vendor of ACCOUNT_VENDORS) {
      const key = await this.platformKey(vendor);
      if (!key) {
        accounts[vendor] = { ok: false, at, skipped: 'no platform key' };
        continue;
      }
      try {
        const history = await this.database.db
          .select()
          .from(vendorAccountSnapshots)
          .where(and(eq(vendorAccountSnapshots.vendor, vendor), lt(vendorAccountSnapshots.day, utcDay(now))))
          .orderBy(desc(vendorAccountSnapshots.takenAt))
          .limit(14);
        const prev = history[0] ?? null;
        const reading = await this.readAccount(vendor, key, now, prev, elevenMultipliers);
        const logged = await this.loggedSpend(vendor, reading.windowFrom ?? reading.windowTo, reading.windowTo);
        let expectedUnits = reading.expectedUnits ?? null;
        if (vendor === 'elevenlabs' && typeof reading.vendorUnits === 'number') {
          expectedUnits = expectedElevenLabsCredits(logged, elevenMultipliers);
        }
        const r = reconcileVendorSpend(
          {
            vendorUsd: reading.vendorUsd,
            vendorUnits: reading.vendorUnits,
            expectedUnits,
            loggedUsd: logged.usd,
            noWindow: reading.noWindow,
            baselineUnitsPerUsd: baselineUnitsPerUsd(history.map((h) => (h.unitsPerUsd === null ? null : Number(h.unitsPerUsd)))),
          },
          { ...DEFAULT_RECONCILE_POLICY, ...reading.policy },
        );
        const implied = impliedRates(r.factor, logged.usd, { seconds: logged.seconds, characters: logged.characters });
        const values = {
          vendor,
          day: utcDay(now),
          takenAt: now,
          windowFrom: reading.windowFrom,
          windowTo: reading.windowTo,
          balance: numText(reading.balance),
          balanceUnit: reading.balanceUnit ?? null,
          vendorUnits: numText(reading.vendorUnits),
          vendorUnit: reading.vendorUnit ?? null,
          vendorUsd: numText(reading.vendorUsd),
          expectedUnits: numText(expectedUnits),
          loggedUsd: String(logged.usd),
          loggedCalls: logged.calls,
          status: r.status,
          driftPct: numText(r.driftPct),
          factor: numText(r.factor),
          unitsPerUsd: numText(r.unitsPerUsd),
          implied,
          detail: { ...(reading.detail ?? {}), loggedSeconds: logged.seconds, loggedCharacters: logged.characters },
          error: null,
        };
        const [row] = await this.database.db
          .insert(vendorAccountSnapshots)
          .values(values)
          .onConflictDoUpdate({ target: [vendorAccountSnapshots.vendor, vendorAccountSnapshots.day], set: values })
          .returning({ id: vendorAccountSnapshots.id, alertedAt: vendorAccountSnapshots.alertedAt });
        accounts[vendor] = { ok: true, at };
        if (row && !row.alertedAt && RECONCILE_ALERT_STATUSES.includes(r.status)) {
          const [last] = await this.database.db
            .select({ alertedAt: vendorAccountSnapshots.alertedAt })
            .from(vendorAccountSnapshots)
            .where(and(eq(vendorAccountSnapshots.vendor, vendor), isNotNull(vendorAccountSnapshots.alertedAt)))
            .orderBy(desc(vendorAccountSnapshots.alertedAt))
            .limit(1);
          if (accountAlertDue(last?.alertedAt ?? null, prev?.status ?? null, now, ACCOUNT_ALERT_EVERY_MS)) {
            const label = ACCOUNT_VENDOR_LABELS[vendor];
            alerts.push({
              id: row.id,
              label,
              line: reconcileAlertLine(label, {
                status: r.status,
                driftPct: r.driftPct,
                vendorUsd: reading.vendorUsd,
                vendorUnits: reading.vendorUnits,
                unit: reading.vendorUnit,
                loggedUsd: logged.usd,
                implied,
              }),
            });
          }
        }
      } catch (err: any) {
        accounts[vendor] = { ok: false, at, error: String(err?.message ?? err).slice(0, 200) };
        this.logger.warn(`[VendorPrices] ${vendor} account check failed: ${err?.message ?? err}`);
      }
    }
    return alerts;
  }

  /** One vendor's balance / usage for its window (fal / Runway: the last 7 whole UTC days; others: since the last reading). */
  private async readAccount(
    vendor: AccountVendor,
    key: string,
    now: Date,
    prev: VendorAccountSnapshot | null,
    elevenMultipliers: Map<string, number>,
  ): Promise<AccountReading> {
    const today = new Date(`${utcDay(now)}T00:00:00.000Z`);
    const weekAgo = new Date(today.getTime() - USAGE_WINDOW_DAYS * 24 * 3600_000);
    const prevBalance = prev?.balance === null || prev?.balance === undefined ? null : Number(prev.balance);
    switch (vendor) {
      case 'fal': {
        let usd = 0;
        let lines = 0;
        const byEndpoint: Record<string, number> = {};
        let cursor: string | null = null;
        for (let page = 0; page < 10; page++) {
          const qs = new URLSearchParams({ start: weekAgo.toISOString(), end: today.toISOString(), limit: '1000' });
          if (cursor) qs.set('cursor', cursor);
          const u = parseFalUsage(await this.vendorJson(`${FAL_USAGE_URL}?${qs.toString()}`, { headers: { Authorization: `Key ${key}` } }));
          usd += u.usd;
          lines += u.lines;
          for (const [e, v] of Object.entries(u.byEndpoint)) byEndpoint[e] = (byEndpoint[e] ?? 0) + v;
          cursor = u.nextCursor;
          if (!cursor) break;
        }
        return {
          windowFrom: weekAgo,
          windowTo: today,
          vendorUsd: Math.round(usd * 1e6) / 1e6,
          vendorUnit: 'usd',
          detail: { lines, byEndpoint: topN(byEndpoint, 10) },
        };
      }
      case 'runway': {
        const headers = { Authorization: `Bearer ${key}`, 'X-Runway-Version': RUNWAY_API_VERSION };
        const org = parseRunwayOrganization(await this.vendorJson(`${RUNWAY_API_URL}/organization`, { headers }));
        const usage = parseRunwayUsage(
          await this.vendorJson(`${RUNWAY_API_URL}/organization/usage`, {
            method: 'POST',
            headers,
            body: { startDate: utcDay(weekAgo), beforeDate: utcDay(today) },
          }),
        );
        if (!usage) throw new Error('no usage results in the answer');
        return {
          windowFrom: weekAgo,
          windowTo: today,
          balance: org?.creditBalance ?? null,
          balanceUnit: 'credits',
          vendorUnits: usage.credits,
          vendorUnit: 'credits',
          vendorUsd: Math.round(usage.credits * RUNWAY_USD_PER_CREDIT * 1e6) / 1e6,
          detail: { byModel: topN(usage.byModel, 10), usdPerCredit: RUNWAY_USD_PER_CREDIT },
        };
      }
      case 'elevenlabs': {
        const sub = parseElevenLabsSubscription(await this.vendorJson(ELEVENLABS_SUBSCRIPTION_URL, { headers: { 'xi-api-key': key } }));
        if (!sub) throw new Error('no character_count in the answer');
        const d = prev?.detail ?? null;
        const prevSub =
          d && typeof d.characterCount === 'number'
            ? { characterCount: d.characterCount, nextResetUnix: typeof d.nextResetUnix === 'number' ? d.nextResetUnix : null }
            : null;
        const used = elevenLabsCreditsUsed(prevSub, sub);
        return {
          windowFrom: prev ? prev.takenAt : null,
          windowTo: now,
          balance: sub.characterLimit !== null ? sub.characterLimit - sub.characterCount : null,
          balanceUnit: 'credits',
          vendorUnits: used,
          vendorUnit: 'credits',
          noWindow: !!prevSub && used === null,
          detail: {
            tier: sub.tier,
            characterCount: sub.characterCount,
            characterLimit: sub.characterLimit,
            nextResetUnix: sub.nextResetUnix,
            overage: sub.overageAmount,
            nextInvoiceCents: sub.nextInvoiceCents,
            multipliers: Object.fromEntries(elevenMultipliers),
          },
          policy: { minUnits: 1000 },
        };
      }
      case 'luma': {
        const c = parseLumaCredits(await this.vendorJson(LUMA_CREDITS_URL, { headers: { Authorization: `Bearer ${key}` } }));
        if (!c) throw new Error('no credit_balance in the answer');
        const drop = balanceDrop(prevBalance, c.balance);
        return {
          windowFrom: prev ? prev.takenAt : null,
          windowTo: now,
          balance: c.balance,
          balanceUnit: 'credits',
          vendorUnits: drop,
          vendorUnit: 'credits',
          noWindow: prevBalance !== null && drop === null,
          policy: { minUnits: 100 },
        };
      }
      case 'kling': {
        const token = klingJwt(key, now);
        if (!token) throw new Error('the Kling key must be saved as ACCESS_KEY:SECRET_KEY');
        const qs = new URLSearchParams({ start_time: String(weekAgo.getTime()), end_time: String(now.getTime()) });
        const k = parseKlingCosts(await this.vendorJson(`${KLING_COSTS_URL}?${qs.toString()}`, { headers: { Authorization: `Bearer ${token}` } }));
        if (!k) throw new Error('no resource packs in the answer');
        const drop = balanceDrop(prevBalance, k.remaining);
        return {
          windowFrom: prev ? prev.takenAt : null,
          windowTo: now,
          balance: k.remaining,
          balanceUnit: 'units',
          vendorUnits: drop,
          vendorUnit: 'units',
          noWindow: prevBalance !== null && drop === null,
          detail: { packs: k.packs },
          policy: { minUnits: 1 },
        };
      }
    }
  }

  /** In-app notification (and push) to every super admin, in Leadhood's workspace when they are in it. */
  private async notifySuperAdmins(title: string, content: string) {
    const db = this.database.db;
    const admins = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.isSuperAdmin, true), isNull(users.deletedAt)));
    if (!admins.length) return;
    const ventaiqOrg = await this.onboardingCosts.ventaiqOrgId().catch(() => null);
    const memberships = await db
      .select({ userId: organizationMemberships.userId, organizationId: organizationMemberships.organizationId })
      .from(organizationMemberships)
      .where(inArray(organizationMemberships.userId, admins.map((a) => a.id)))
      .orderBy(asc(organizationMemberships.createdAt));
    for (const a of admins) {
      const mine = memberships.filter((m) => m.userId === a.id);
      const org = mine.find((m) => m.organizationId === ventaiqOrg)?.organizationId ?? mine[0]?.organizationId;
      if (!org) continue;
      await this.notifications
        .createNotification(org, a.id, title, content, 'ai_budget_alert', { event: 'vendor_prices', link: '/admin/ai-platform' })
        .catch((err) => this.logger.warn(`[VendorPrices] notify ${a.id} failed: ${err?.message ?? err}`));
    }
  }

  /** Everything the Vendor prices tab and get_vendor_prices show. */
  async view(now = new Date()) {
    const since = new Date(now.getTime() - 30 * 24 * 3600_000);
    const [rows, state, snapshots] = await Promise.all([
      this.database.db.select().from(vendorLivePrices).orderBy(asc(vendorLivePrices.vendor), asc(vendorLivePrices.model)),
      this.readState().catch((): SyncState => ({})),
      this.database.db
        .select()
        .from(vendorAccountSnapshots)
        .where(gte(vendorAccountSnapshots.takenAt, since))
        .orderBy(desc(vendorAccountSnapshots.takenAt))
        .catch((): VendorAccountSnapshot[] => []),
    ]);
    const policy = this.policy;
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const prices = rows
      .filter((r) => r.kind !== 'manual')
      .map((r) => ({
        key: r.key,
        vendor: r.vendor,
        model: r.model,
        kind: r.kind,
        status: r.status,
        ourPrice: r.base,
        livePrice: r.live,
        billedPrice: r.effective,
        source: r.source,
        sourceModel: r.sourceModel,
        fetchedAt: r.fetchedAt?.toISOString() ?? null,
        approvedAt: r.approvedAt?.toISOString() ?? null,
        lastVerifiedAt: r.lastVerifiedAt?.toISOString() ?? null,
        driftPct: priceDriftPct(r.base, r.live),
        needsCheck: r.status === 'not_in_feed' && isPriceCheckStale(r.lastVerifiedAt, now, policy.manualMaxAgeDays),
      }));
    const manual = MANUAL_PRICE_VENDORS.map((m) => {
      const r = byKey.get(m.key);
      const priceApi = state.vendorApis?.[m.vendor] ?? null;
      const account = state.accounts?.[m.vendor] ?? null;
      return {
        key: m.key,
        vendor: m.vendor,
        label: m.label,
        where: m.where,
        pricePage: m.pricePage,
        lastVerifiedAt: r?.lastVerifiedAt?.toISOString() ?? null,
        note: r?.note ?? null,
        /** How the vendor is watched now: its price API, a balance check, or only this reminder. */
        priceApiAt: priceApi?.ok ? priceApi.at : null,
        balanceCheckAt: account?.ok ? account.at : null,
        stale: !this.priceApiCovers(m.vendor, state, now) && isPriceCheckStale(r?.lastVerifiedAt, now, policy.manualMaxAgeDays),
      };
    });
    const accounts = ACCOUNT_VENDORS.map((vendor) => {
      const mine = snapshots.filter((s) => s.vendor === vendor);
      const last = mine[0] ?? null;
      const run = state.accounts?.[vendor] ?? null;
      const method = ACCOUNT_CHECK_METHOD[vendor];
      return {
        vendor,
        label: ACCOUNT_VENDOR_LABELS[vendor],
        source: 'balance check',
        method: method.check,
        priceApi: method.priceApi ? (state.vendorApis?.[vendor] ?? null) : null,
        /** False: built from third-party docs and SDK mirrors, not yet seen answering with our key. */
        verifiedApi: method.verified,
        lastRun: run,
        latest: last ? snapshotView(last) : null,
        history: mine.slice(0, 14).map((s) => ({
          day: s.day,
          status: s.status,
          driftPct: numOrNull(s.driftPct),
          vendorUsd: numOrNull(s.vendorUsd),
          vendorUnits: numOrNull(s.vendorUnits),
          loggedUsd: numOrNull(s.loggedUsd) ?? 0,
          balance: numOrNull(s.balance),
        })),
      };
    });
    return {
      policy,
      reconcilePolicy: DEFAULT_RECONCILE_POLICY,
      sync: state,
      cache: livePriceCacheInfo(),
      prices,
      manual,
      accounts,
      summary: {
        models: prices.length,
        raised: prices.filter((p) => p.status === 'raised').length,
        pendingReview: prices.filter((p) => p.status === 'pending_lower').length,
        rejected: prices.filter((p) => p.status === 'rejected').length,
        notInFeed: prices.filter((p) => p.status === 'not_in_feed').length,
        staleChecks: manual.filter((m) => m.stale).length + prices.filter((p) => p.needsCheck).length,
        fromVendorApi: prices.filter((p) => p.source === 'vendor_api' && p.livePrice).length,
        realCostHigher: accounts.filter((a) => a.latest && RECONCILE_ALERT_STATUSES.includes(a.latest.status as never)).length,
      },
    };
  }

  /**
   * Super admin review of one row: approve (bill a lower live price), clear_approval, or verified
   * (I checked the vendor's price page today, for a vendor or model without a feed).
   */
  async review(key: string, action: VendorPriceReviewAction, userId: string | null, note?: string | null) {
    const k = String(key || '').trim();
    if (!k) throw new BadRequestException('key is required');
    const now = new Date();
    if (action === 'verified') {
      const manual = MANUAL_PRICE_VENDORS.find((m) => m.key === k);
      const [row] = await this.database.db.select().from(vendorLivePrices).where(eq(vendorLivePrices.key, k)).limit(1);
      if (!row && !manual) throw new NotFoundException(`No vendor price ${k}`);
      const cleanNote = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null;
      if (!row && manual) {
        await this.database.db.insert(vendorLivePrices).values({
          key: manual.key,
          vendor: manual.vendor,
          model: manual.label,
          kind: 'manual',
          status: 'manual',
          source: 'manual',
          lastVerifiedAt: now,
          verifiedBy: userId,
          note: cleanNote,
        });
      } else {
        await this.database.db
          .update(vendorLivePrices)
          .set({ lastVerifiedAt: now, verifiedBy: userId, note: cleanNote ?? row.note, updatedAt: now })
          .where(eq(vendorLivePrices.key, k));
      }
      return this.view(now);
    }
    if (action !== 'approve' && action !== 'clear_approval') {
      throw new BadRequestException('action must be approve, clear_approval or verified');
    }
    const [row] = await this.database.db.select().from(vendorLivePrices).where(eq(vendorLivePrices.key, k)).limit(1);
    if (!row) throw new NotFoundException(`No vendor price ${k}`);
    if (action === 'approve' && !row.live) throw new BadRequestException('This row has no live price to approve.');
    const approved = action === 'approve' ? row.live : null;
    const ev = evaluatePriceRow(row.base, row.live, approved, this.policy);
    await this.database.db
      .update(vendorLivePrices)
      .set({
        approved,
        approvedBy: approved ? userId : null,
        approvedAt: approved ? now : null,
        status: ev.status,
        effective: ev.effective,
        // The owner has seen this exact change: no alert for it again.
        alertedFingerprint: priceAlertFingerprint(ev.status, row.live),
        updatedAt: now,
      })
      .where(eq(vendorLivePrices.key, k));
    await this.reloadCache();
    return this.view(now);
  }
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);
const numText = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? String(n) : null);
const topN = (o: Record<string, number>, n: number) =>
  Object.fromEntries(
    Object.entries(o)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k, v]) => [k, Math.round(v * 1e4) / 1e4]),
  );

const numOrNull = (v: string | number | null | undefined) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

function snapshotView(s: VendorAccountSnapshot) {
  return {
    day: s.day,
    takenAt: s.takenAt.toISOString(),
    windowFrom: s.windowFrom?.toISOString() ?? null,
    windowTo: s.windowTo?.toISOString() ?? null,
    status: s.status,
    driftPct: numOrNull(s.driftPct),
    factor: numOrNull(s.factor),
    vendorUsd: numOrNull(s.vendorUsd),
    vendorUnits: numOrNull(s.vendorUnits),
    vendorUnit: s.vendorUnit,
    expectedUnits: numOrNull(s.expectedUnits),
    loggedUsd: numOrNull(s.loggedUsd) ?? 0,
    loggedCalls: s.loggedCalls,
    balance: numOrNull(s.balance),
    balanceUnit: s.balanceUnit,
    implied: s.implied,
    detail: s.detail,
    alertedAt: s.alertedAt?.toISOString() ?? null,
  };
}

/** Largest relative gap between a live price and ours, in % (+ = vendor dearer); null without a common field. */
function priceDriftPct(base: Record<string, number> | null | undefined, live: Record<string, number> | null | undefined): number | null {
  if (!base || !live) return null;
  let worst: number | null = null;
  for (const [k, b] of Object.entries(base)) {
    const l = live[k];
    if (typeof b !== 'number' || typeof l !== 'number' || !(b > 0)) continue;
    const d = Math.round(((l - b) / b) * 10_000) / 100;
    if (worst === null || Math.abs(d) > Math.abs(worst)) worst = d;
  }
  return worst;
}

function sameRates(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && Math.abs(a[k] - b[k]) <= Math.abs(b[k]) * 1e-9);
}
