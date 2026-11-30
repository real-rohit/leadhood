import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { SALES_MODULE_KEY, dateIst } from '../contracts.js';
import { rowsOf, withOrg } from '../sales-db.util.js';
import { SalesSettingsService } from '../sales-settings.service.js';
import {
  SALES_VALUE_SETTINGS_KEY,
  type SalesValueDigest,
} from './contracts.js';

const HOUR_MS = 3600_000;
/** The reminder goes out from this hour (India time). */
const DIGEST_HOUR_IST = 9;
/** Sales older than this are not in the reminder (they belong to the backfill). */
const DIGEST_WINDOW_DAYS = 90;

export interface DigestRow {
  salespersonId: string | null;
  salespersonName: string | null;
  estimated: number;
  missing: number;
}

/** Is the reminder due now? Daily from 9:00 India time; weekly on Mondays from 9:00. Pure. */
export function digestDue(kind: SalesValueDigest, now = new Date()): boolean {
  if (kind === 'off') return false;
  const ist = new Date(now.getTime() + 5.5 * HOUR_MS);
  if (ist.getUTCHours() < DIGEST_HOUR_IST) return false;
  return kind === 'daily' || ist.getUTCDay() === 1;
}

/**
 * The confirm reminder (package S3): daily or weekly, to each salesperson (their sales) and to the
 * owner and admins (all), of sales whose value is estimated or missing. An in-app notification with
 * push, opening Sales → To confirm. Off by default; never runs under DISABLE_BACKGROUND_WORKERS.
 */
@Injectable()
export class SalesValueDigestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SalesValueDigestService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly settings: SalesSettingsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    this.timer = setInterval(() => {
      void this.runDue().catch((err) =>
        this.logger.warn(
          `sales value reminder failed: ${String(err?.message || err)}`,
        ),
      );
    }, HOUR_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async runDue(now = new Date()) {
    const orgs = rowsOf<{ id: string; digest: string | null }>(
      await this.db.execute(sql`
        select id, settings->${SALES_VALUE_SETTINGS_KEY}->>'digest' as digest from organizations
        where coalesce(settings->'enabledModules'->>${SALES_MODULE_KEY}, 'false') = 'true'
          and coalesce(settings->${SALES_VALUE_SETTINGS_KEY}->>'digest', 'off') <> 'off'`),
    );
    for (const o of orgs) {
      const vs = await this.settings.valueSettings(o.id);
      if (!digestDue(vs.digest, now) || !(await this.settings.moduleOn(o.id)))
        continue;
      const lock = `sales-value:digest:${o.id}:${dateIst(now)}`;
      if (
        !(await this.redis
          .setIfNotExists(lock, '1', 36 * 3600)
          .catch(() => false))
      )
        continue;
      await this.send(o.id).catch((err) =>
        this.logger.warn(
          `sales value reminder for ${o.id} failed: ${String(err?.message || err)}`,
        ),
      );
    }
  }

  /** Counts per salesperson of sales to confirm (last 90 days). */
  async rows(organizationId: string): Promise<DigestRow[]> {
    return withOrg(this.db, organizationId, async (tx) =>
      rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select s.salesperson_id, coalesce(max(u.name), max(s.salesperson_name)) as name,
            count(*) filter (where s.value_standing = 'estimated')::int as estimated,
            count(*) filter (where s.value_standing = 'missing')::int as missing
          from sales s left join users u on u.id = s.salesperson_id
          where s.organization_id = ${organizationId} and s.status <> 'cancelled'
            and s.value_standing in ('estimated', 'missing')
            and s.sale_date >= (now() - ${`${DIGEST_WINDOW_DAYS} days`}::interval)::date
          group by s.salesperson_id`),
      ).map((r) => ({
        salespersonId: r.salesperson_id ?? null,
        salespersonName: r.name ?? null,
        estimated: Number(r.estimated),
        missing: Number(r.missing),
      })),
    );
  }

  /** What the reminder holds now (no message): for MCP and the settings page. */
  async preview(organizationId: string) {
    const rows = await this.rows(organizationId);
    return {
      settings: await this.settings.valueSettings(organizationId),
      total: {
        estimated: rows.reduce((a, r) => a + r.estimated, 0),
        missing: rows.reduce((a, r) => a + r.missing, 0),
      },
      bySalesperson: rows,
    };
  }

  /** Send the reminder now: one notification per salesperson, one per owner / admin. */
  async send(organizationId: string): Promise<{ notified: number }> {
    if (!this.notifications) return { notified: 0 };
    const vs = await this.settings.valueSettings(organizationId);
    const rows = await this.rows(organizationId);
    let notified = 0;
    const note = async (userId: string, estimated: number, missing: number) => {
      const n = estimated + missing;
      if (!n) return;
      await this.notifications!.createNotification(
        organizationId,
        userId,
        'Sales to confirm',
        `${n} sales need their value: ${estimated} estimated, ${missing} missing. Confirm them in Sales.`,
        'workflow_alert',
        {
          event: 'sales_value_to_confirm',
          url: '/dashboard/sales?value=to_confirm',
          estimated,
          missing,
        },
      );
      notified++;
    };
    const members = new Set(
      rowsOf<{ user_id: string }>(
        await this.db.execute(
          sql`select user_id from organization_memberships where organization_id = ${organizationId}`,
        ),
      ).map((r) => r.user_id),
    );
    const admins = rowsOf<{ user_id: string }>(
      await this.db.execute(sql`select user_id from organization_memberships
        where organization_id = ${organizationId} and role in ('owner', 'admin')`),
    ).map((r) => r.user_id);
    // An owner / admin who also sells gets the whole list once, not their part as well.
    const ownerGetsAll = new Set(vs.digestToOwner ? admins : []);
    if (vs.digestToSalesperson) {
      for (const r of rows) {
        if (
          !r.salespersonId ||
          !members.has(r.salespersonId) ||
          ownerGetsAll.has(r.salespersonId)
        )
          continue;
        await note(r.salespersonId, r.estimated, r.missing);
      }
    }
    if (vs.digestToOwner) {
      const estimated = rows.reduce((a, r) => a + r.estimated, 0);
      const missing = rows.reduce((a, r) => a + r.missing, 0);
      for (const id of admins) await note(id, estimated, missing);
    }
    return { notified };
  }
}
