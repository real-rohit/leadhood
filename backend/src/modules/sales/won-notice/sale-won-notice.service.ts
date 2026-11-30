import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { orgAppUrl } from '../../app-domains/app-domain.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import {
  SALE_WON_NOTICE_EVENT,
  num,
  type SaleWonNoticeEvent,
  type SalesSettings,
} from '../contracts.js';
import { rowsOf, withOrg } from '../sales-db.util.js';
import { SalesSettingsService } from '../sales-settings.service.js';
import {
  WON_NOTICE_WINDOW_MS,
  buildWonNotice,
  type WonNoticeItem,
} from './won-notice.util.js';

const SENT_TTL_S = 30 * 86400;
const QUEUE_TTL_S = 86400;
const SWEEP_MS = 60_000;

type Pending = Pick<SaleWonNoticeEvent, 'saleId' | 'leadId' | 'mode'> & {
  at: number;
};

export interface Recipient {
  userId: string;
  phone: string | null;
}

const k = {
  sent: (saleId: string) => `sales:won-notice:sent:${saleId}`,
  queue: (org: string) => `sales:won-notice:queue:${org}`,
  window: (org: string) => `sales:won-notice:window:${org}`,
  lock: (org: string) => `sales:won-notice:lock:${org}`,
  orgs: 'sales:won-notice:orgs',
};

/**
 * Tells the owner (and admins, if set) when a sale marks a lead Won or proposes it (owner 2026-11-24).
 * Bell notification + app push, and WhatsApp from the workspace's default notifier number when the
 * channel says so — the same path other owner alerts use (budget watch, CPL alerts, trade alerts).
 * No spam: sales within 10 minutes of the first go out as one message; each sale at most once.
 * There is no owner quiet-hours setting in the app today, so nothing is held for one.
 * Timers never run under DISABLE_BACKGROUND_WORKERS (no WhatsApp from local test servers).
 */
@Injectable()
export class SaleWonNoticeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SaleWonNoticeService.name);
  private sweeper: NodeJS.Timeout | null = null;
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly settings: SalesSettingsService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional()
    @InjectQueue('outbound-messages')
    private readonly outbound?: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  private get timersOn() {
    return process.env.DISABLE_BACKGROUND_WORKERS !== 'true';
  }

  onModuleInit() {
    if (!this.timersOn) return;
    // Backup for windows whose in-process timer was lost (restart, other replica).
    this.sweeper = setInterval(() => {
      void this.sweep().catch((err) =>
        this.logger.warn(`won notice sweep failed: ${String(err?.message || err)}`),
      );
    }, SWEEP_MS);
    this.sweeper.unref?.();
  }

  onModuleDestroy() {
    if (this.sweeper) clearInterval(this.sweeper);
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  @OnEvent(SALE_WON_NOTICE_EVENT, { async: true })
  async onNotice(e: SaleWonNoticeEvent) {
    try {
      await this.enqueue(e);
    } catch (err) {
      this.logger.warn(
        `won notice for sale ${e?.saleId} not queued: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** Queue one sale for the owner. 'off' = setting off; 'duplicate' = this sale was already told. */
  async enqueue(
    e: SaleWonNoticeEvent,
    now = Date.now(),
  ): Promise<'queued' | 'off' | 'duplicate'> {
    if (!e?.organizationId || !e.saleId || !e.leadId) return 'off';
    const s = await this.settings.get(e.organizationId);
    if (!s.moduleOn || !s.wonNoticeOn) return 'off';
    if (!(await this.redis.setIfNotExists(k.sent(e.saleId), '1', SENT_TTL_S)))
      return 'duplicate';
    const item: Pending = {
      saleId: e.saleId,
      leadId: e.leadId,
      mode: e.mode,
      at: now,
    };
    const c = this.redis.getClient();
    await c.rpush(k.queue(e.organizationId), JSON.stringify(item));
    await c.expire(k.queue(e.organizationId), QUEUE_TTL_S);
    const opened = await this.redis.setIfNotExists(
      k.window(e.organizationId),
      String(now),
      QUEUE_TTL_S,
    );
    if (opened) {
      await c.sadd(k.orgs, e.organizationId);
      if (this.timersOn) {
        const t = setTimeout(() => {
          this.timers.delete(t);
          void this.flush(e.organizationId).catch((err) =>
            this.logger.warn(`won notice flush failed: ${String(err?.message || err)}`),
          );
        }, WON_NOTICE_WINDOW_MS);
        t.unref?.();
        this.timers.add(t);
      }
    }
    return 'queued';
  }

  /** Flush every workspace whose 10-minute window has ended. */
  async sweep(now = Date.now()) {
    const c = this.redis.getClient();
    for (const org of await c.smembers(k.orgs)) {
      const start = Number(await this.redis.get(k.window(org)));
      if (!start) {
        // Window key expired with nothing to send.
        if (!(await c.llen(k.queue(org)))) await c.srem(k.orgs, org);
        else await this.flush(org);
        continue;
      }
      if (now - start >= WON_NOTICE_WINDOW_MS) await this.flush(org);
    }
  }

  /** Send what is queued for one workspace as one message. Returns how many people were told. */
  async flush(organizationId: string): Promise<{ sales: number; notified: number; whatsapp: number }> {
    const none = { sales: 0, notified: 0, whatsapp: 0 };
    if (!(await this.redis.setIfNotExists(k.lock(organizationId), '1', 60)))
      return none;
    try {
      const c = this.redis.getClient();
      const res = await c
        .multi()
        .lrange(k.queue(organizationId), 0, -1)
        .del(k.queue(organizationId))
        .del(k.window(organizationId))
        .srem(k.orgs, organizationId)
        .exec();
      const raw = ((res?.[0]?.[1] as string[] | undefined) ?? []).slice();
      const pending: Pending[] = [];
      const seen = new Set<string>();
      for (const r of raw) {
        try {
          const p = JSON.parse(r) as Pending;
          if (p?.saleId && !seen.has(p.saleId)) {
            seen.add(p.saleId);
            pending.push(p);
          }
        } catch {
          /* skip a bad entry */
        }
      }
      if (!pending.length) return none;
      const s = await this.settings.get(organizationId);
      if (!s.moduleOn || !s.wonNoticeOn) return none;
      const items = await this.loadItems(organizationId, pending);
      if (!items.length) return none;
      const msg = buildWonNotice(items, await orgAppUrl(organizationId));
      if (!msg) return none;
      const people = await this.recipients(organizationId, s);
      let notified = 0;
      for (const p of people) {
        try {
          await this.notifications?.createNotification(
            organizationId,
            p.userId,
            msg.title,
            msg.text.replace(/\*/g, '').slice(0, 1000),
            'workflow_alert',
            {
              event: 'sales.won_notice',
              url: msg.path,
              saleIds: items.map((i) => i.saleId),
              ...(items.length === 1
                ? { leadId: items[0].leadId, saleId: items[0].saleId }
                : {}),
            },
          );
          notified++;
        } catch (err: any) {
          this.logger.warn(`won notice bell to ${p.userId} failed: ${err?.message || err}`);
        }
      }
      const whatsapp =
        s.wonNoticeChannel === 'inapp_whatsapp'
          ? await this.whatsApp(organizationId, people, msg.text)
          : 0;
      return { sales: items.length, notified, whatsapp };
    } finally {
      await this.redis.del(k.lock(organizationId)).catch(() => 0);
    }
  }

  /** The sales as they are now (this workspace only). Cancelled / dismissed / moved sales drop out. */
  async loadItems(organizationId: string, pending: Pending[]): Promise<WonNoticeItem[]> {
    const ids = pending.map((p) => p.saleId);
    const rows = await withOrg(this.db, organizationId, async (tx) =>
      rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select s.id, s.lead_id, s.value, s.currency, s.value_standing, s.items, s.source,
            s.status, s.win_state, s.metadata, s.salesperson_name, u.name as salesperson,
            l.name as lead_name, st.kind as stage_kind
          from sales s
          join leads l on l.id = s.lead_id and l.organization_id = s.organization_id and l.deleted_at is null
          left join lead_stages st on st.id = l.stage_id
          left join users u on u.id = s.salesperson_id
          where s.organization_id = ${organizationId}
            and s.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`),
      ),
    );
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    const out: WonNoticeItem[] = [];
    for (const p of pending) {
      const r = byId.get(p.saleId);
      if (!r || r.status === 'cancelled') continue;
      let mode: 'won' | 'proposed';
      if (r.stage_kind === 'won' || r.win_state === 'applied') mode = 'won';
      else if (r.win_state === 'proposed') mode = 'proposed';
      else continue; // dismissed, or moved off the Won flow
      const meta = (r.metadata ?? {}) as Record<string, unknown>;
      const items = Array.isArray(r.items) ? r.items : [];
      out.push({
        saleId: p.saleId,
        leadId: String(r.lead_id),
        mode,
        leadName: String(r.lead_name || ''),
        value: r.value === null || r.value === undefined ? null : num(r.value),
        currency: String(r.currency || 'INR'),
        valueStanding: String(r.value_standing || 'exact'),
        products: items
          .map((i: any) => String(i?.name || i?.family || '').trim())
          .filter(Boolean),
        soldBy: (r.salesperson || r.salesperson_name || null) as string | null,
        source: String(r.source),
        via: typeof meta.via === 'string' ? meta.via : null,
        sourceLabel:
          typeof meta.proformaNumber === 'string'
            ? meta.proformaNumber
            : typeof meta.dealNo === 'string'
              ? meta.dealNo
              : null,
      });
    }
    return out;
  }

  /** Owner (and admins when set), not blocked, with their WhatsApp number when they have one. */
  async recipients(organizationId: string, s: SalesSettings): Promise<Recipient[]> {
    const roles = s.wonNoticeTo === 'owner_admins' ? ['owner', 'admin'] : ['owner'];
    const rows = rowsOf<{ user_id: string; phone: string | null }>(
      await this.db.execute(sql`
        select m.user_id, u.profile->>'whatsappNumber' as phone
        from organization_memberships m join users u on u.id = m.user_id
        where m.organization_id = ${organizationId} and m.blocked_at is null
          and m.role in (${sql.join(roles.map((r) => sql`${r}`), sql`, `)})`),
    );
    return rows.map((r) => ({
      userId: r.user_id,
      phone: r.phone ? String(r.phone).trim() || null : null,
    }));
  }

  /** One WhatsApp per person from the default notifier number; none when the workspace has no notifier. */
  private async whatsApp(organizationId: string, people: Recipient[], text: string) {
    if (!this.outbound) return 0;
    const [notifier] = rowsOf<{
      provider_instance_id: string;
      provider: string;
      metadata: unknown;
    }>(
      await this.db.execute(sql`
        select provider_instance_id, provider, metadata from whatsapp_instances
        where organization_id = ${organizationId} and is_default_agent_notifier = true limit 1`),
    );
    if (!notifier) return 0;
    let sent = 0;
    for (const p of people) {
      if (!p.phone) continue;
      try {
        await this.outbound.add('send-message', {
          isAgentNotification: true,
          providerInstanceId: notifier.provider_instance_id,
          provider: notifier.provider,
          apiKey: notifier.metadata,
          to: p.phone,
          type: 'text',
          text,
          organizationId,
        });
        sent++;
      } catch (err: any) {
        this.logger.warn(`won notice WhatsApp to ${p.userId} not queued: ${err?.message || err}`);
      }
    }
    return sent;
  }
}
