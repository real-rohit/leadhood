import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import { organizationMemberships, organizations, users, whatsappInstances } from '../../core/database/schema/index.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { resolveOrgTimezone, zonedDateKey, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { MetaAdsDashboardService } from './meta-ads-dashboard.service.js';
import { setConnectionMetaKey } from './meta-ads-metadata.util.js';
import { metaGraphBaseUrl } from '../evolution/providers/meta-cloud-env.js';

const TICK_MS = 30 * 60 * 1000;
const CHECK_HOUR = 10;
const PATH = '/dashboard/settings/meta-ads';

export interface CplAlertSettings {
  enabled: boolean;
  /** Warn when an active ad's cost per lead over the window is above this (ad account currency). */
  maxCostPerLead: number | null;
  /** Same for cost per qualified lead (Ad ROI's "qualified" step). */
  maxCostPerQualified: number | null;
  windowDays: number;
  /** Ads that spent less than this in the window are not judged yet. */
  minSpend: number;
}

export function readCplSettings(raw: unknown): CplAlertSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CplAlertSettings>;
  const pos = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);
  const days = Math.round(Number(r.windowDays));
  return {
    enabled: r.enabled === true,
    maxCostPerLead: pos(r.maxCostPerLead),
    maxCostPerQualified: pos(r.maxCostPerQualified),
    windowDays: [1, 3, 7].includes(days) ? days : 3,
    minSpend: pos(r.minSpend) ?? 500,
  };
}

export interface CplWarning {
  adId: string;
  adName: string;
  spend: number;
  leads: number;
  qualified: number;
  costPerLead: number | null;
  costPerQualified: number | null;
  reason: 'cpl' | 'cpq' | 'no_leads';
}

/** Which ads are over the limits (pure; exported for tests). */
export function cplWarnings(
  rows: { objectId: string; objectName: string | null; spend: number; leads: number; cpl: number | null; funnel: { qualified: number; costPerQualified: number | null } }[],
  s: CplAlertSettings,
  active: Set<string>,
): CplWarning[] {
  const out: CplWarning[] = [];
  for (const r of rows) {
    if (!active.has(r.objectId) || r.spend < s.minSpend) continue;
    const base = {
      adId: r.objectId,
      adName: r.objectName || r.objectId,
      spend: Math.round(r.spend),
      leads: r.leads,
      qualified: r.funnel.qualified,
      costPerLead: r.cpl != null ? Math.round(r.cpl) : null,
      costPerQualified: r.funnel.costPerQualified != null ? Math.round(r.funnel.costPerQualified) : null,
    };
    if (s.maxCostPerLead && r.leads === 0 && r.spend >= s.maxCostPerLead * 2) out.push({ ...base, reason: 'no_leads' });
    else if (s.maxCostPerLead && r.cpl != null && r.cpl > s.maxCostPerLead) out.push({ ...base, reason: 'cpl' });
    else if (s.maxCostPerQualified && r.funnel.costPerQualified != null && r.funnel.costPerQualified > s.maxCostPerQualified) {
      out.push({ ...base, reason: 'cpq' });
    }
  }
  return out.sort((a, b) => b.spend - a.spend);
}

/**
 * Cost-per-lead watch on the Meta Ads account: every morning, active ads whose cost per lead
 * (or cost per qualified lead) over the last days is above the owner's limit are reported to
 * owners/admins (bell + WhatsApp from the team notifier). Nothing is paused automatically
 * (owner rule): the Meta Ads page lists the warnings with a Pause button.
 */
@Injectable()
export class MetaCplAlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MetaCplAlertsService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly dashboard: MetaAdsDashboardService,
    private readonly notifications: NotificationsService,
    @Optional() @InjectQueue('outbound-messages') private readonly outboundQueue?: Queue,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async connection(organizationId: string) {
    const [c] = await this.db
      .select({ adAccountId: metaAdsConnections.adAccountId, accessToken: metaAdsConnections.accessToken, metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    const token = c ? ((await this.tokens?.tokenOr(organizationId, 'ads', c.accessToken)) ?? c.accessToken) : null;
    if (!c?.adAccountId || !token) return null;
    return {
      act: c.adAccountId.startsWith('act_') ? c.adAccountId : `act_${c.adAccountId}`,
      token,
      settings: readCplSettings((c.metadata as any)?.cplAlert),
      metadata: (c.metadata ?? {}) as Record<string, unknown>,
    };
  }

  async getSettings(organizationId: string) {
    const conn = await this.connection(organizationId);
    return conn ? conn.settings : readCplSettings({});
  }

  async updateSettings(organizationId: string, patch: Partial<CplAlertSettings>) {
    const conn = await this.connection(organizationId);
    if (!conn) throw new BadRequestException('Connect Meta Ads first');
    const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const next = readCplSettings({ ...conn.settings, ...given });
    await setConnectionMetaKey(this.db, organizationId, 'cplAlert', next);
    return next;
  }

  private async graph(method: 'GET' | 'POST', path: string, token: string, params: Record<string, string> = {}) {
    const body = new URLSearchParams({ ...params, access_token: token });
    const res = await fetch(method === 'GET' ? `${metaGraphBaseUrl()}/${path}?${body}` : `${metaGraphBaseUrl()}/${path}`, method === 'GET' ? {} : { method, body });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) throw new BadRequestException(json?.error?.error_user_msg || json?.error?.message || 'Meta refused the request');
    return json;
  }

  /** Today's warnings (also what the Meta Ads page shows). */
  async warnings(organizationId: string, now = new Date()): Promise<{ settings: CplAlertSettings; warnings: CplWarning[] }> {
    const conn = await this.connection(organizationId);
    if (!conn) return { settings: readCplSettings({}), warnings: [] };
    const s = conn.settings;
    if (!s.maxCostPerLead && !s.maxCostPerQualified) return { settings: s, warnings: [] };
    const tz = await this.orgTimezone(organizationId);
    const to = now;
    const from = new Date(now.getTime() - s.windowDays * 86400_000);
    const dash = await this.dashboard.getDashboard(organizationId, from, to, zonedDateKey(from, tz), zonedDateKey(to, tz));
    const ads = await this.graph('GET', `${conn.act}/ads`, conn.token, {
      fields: 'id',
      effective_status: JSON.stringify(['ACTIVE']),
      limit: '200',
    }).catch(() => ({ data: [] }));
    const active = new Set<string>((ads.data ?? []).map((a: { id: string }) => a.id));
    return { settings: s, warnings: cplWarnings(dash.byAd, s, active) };
  }

  /** Owner/admin "Pause" from the warning: the ad only (its ad set and campaign keep running). */
  async pauseAd(organizationId: string, role: string, adId: string) {
    if (!['owner', 'admin', 'super_admin'].includes(role)) throw new ForbiddenException('Only an owner or admin can pause ads');
    if (!/^\d{5,25}$/.test(adId)) throw new BadRequestException('Unknown ad');
    const conn = await this.connection(organizationId);
    if (!conn) throw new BadRequestException('Connect Meta Ads first');
    const ad = await this.graph('GET', adId, conn.token, { fields: 'account_id,name' });
    if (`act_${ad.account_id}` !== conn.act) throw new BadRequestException('That ad is not in this ad account');
    await this.graph('POST', adId, conn.token, { status: 'PAUSED' });
    return { paused: true, adId, name: ad.name };
  }

  private async orgTimezone(organizationId: string) {
    const [org] = await this.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
    return resolveOrgTimezone(org?.settings);
  }

  async tick(now = new Date()): Promise<void> {
    const claimed = await this.redis.setIfNotExists('meta:cpl:tick', String(process.pid), TICK_MS / 1000 - 60).catch(() => false);
    if (!claimed) return;
    const rows = (await this.db.execute(sql`
      select organization_id::text as id from meta_ads_connections
      where coalesce(metadata->'cplAlert'->>'enabled', 'false') = 'true'
    `)) as unknown as { id: string }[];
    for (const { id } of Array.from(rows)) {
      try {
        const tz = await this.orgTimezone(id);
        if (zonedParts(now, tz).hour !== CHECK_HOUR) continue;
        if (!(await this.redis.setIfNotExists(`meta:cpl:${id}:${zonedDateKey(now, tz)}`, '1', 36 * 3600).catch(() => false))) continue;
        const { warnings, settings } = await this.warnings(id, now);
        // One warning per ad per window, so the same ad doesn't ping every morning.
        const fresh: CplWarning[] = [];
        for (const w of warnings) {
          if (await this.redis.setIfNotExists(`meta:cpl:ad:${id}:${w.adId}`, '1', settings.windowDays * 86400).catch(() => false)) fresh.push(w);
        }
        if (fresh.length) await this.send(id, fresh, settings);
      } catch (err) {
        this.logger.warn(`CPL check failed for ${id}: ${(err as Error).message}`);
      }
    }
  }

  private async send(organizationId: string, warnings: CplWarning[], s: CplAlertSettings) {
    const money = (n: number | null) => (n == null ? '-' : `₹${n.toLocaleString('en-IN')}`);
    const lines = warnings.slice(0, 6).map((w) =>
      w.reason === 'no_leads'
        ? `• ${w.adName}: ${money(w.spend)} spent, no leads`
        : w.reason === 'cpl'
          ? `• ${w.adName}: ${money(w.costPerLead)} per lead (limit ${money(s.maxCostPerLead)}) · ${money(w.spend)} spent, ${w.leads} leads`
          : `• ${w.adName}: ${money(w.costPerQualified)} per qualified lead (limit ${money(s.maxCostPerQualified)}) · ${w.qualified} qualified`,
    );
    const base = (process.env.FRONTEND_URL || process.env.APP_URL || '').replace(/\/$/, '');
    const text = [`*Meta ads over your cost limit* (last ${s.windowDays} days)`, ...lines, `Pause from the Meta Ads page: ${base}${PATH}`].join('\n');
    const people = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    const userIds = people.map((p) => p.userId);
    for (const userId of userIds) {
      await this.notifications
        .createNotification(organizationId, userId, 'Meta ads over your cost limit', text.slice(0, 1000), 'workflow_alert', { href: PATH, event: 'meta_ads.cpl_warning' })
        .catch(() => undefined);
    }
    if (!this.outboundQueue || !userIds.length) return;
    const [notifier] = await this.db
      .select({ providerInstanceId: whatsappInstances.providerInstanceId, provider: whatsappInstances.provider, metadata: whatsappInstances.metadata })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.organizationId, organizationId), eq(whatsappInstances.isDefaultAgentNotifier, true)))
      .limit(1);
    if (!notifier) return;
    const persons = await this.db.select({ id: users.id, profile: users.profile }).from(users).where(inArray(users.id, userIds));
    for (const p of persons) {
      const raw = (p.profile as Record<string, unknown> | null)?.whatsappNumber;
      const phone = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
      if (!phone) continue;
      await this.outboundQueue
        .add('send-message', {
          isAgentNotification: true,
          providerInstanceId: notifier.providerInstanceId,
          provider: notifier.provider,
          apiKey: notifier.metadata,
          to: phone,
          type: 'text',
          text,
          organizationId,
        })
        .catch(() => undefined);
    }
  }
}
