import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  organizationMemberships,
  organizations,
  tenantRequests,
  users,
} from '../../core/database/schema/index.js';
import { BillingService } from '../billing/billing.service.js';
import { SalesFunnelService } from '../sales-funnel/sales-funnel.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  applyAdminSubscriptionChange,
  isSubscriptionLocked,
  resolveSubscription,
} from '../onboarding/subscription.util.js';

const MAX_TRIAL_DAYS = 90;
/** A workspace can raise one new request per this window; a repeat press returns the open one. */
const REPEAT_WINDOW_MS = 6 * 60 * 60 * 1000;

export type DeskActor = {
  userId: string;
  organizationId: string | null;
  role: string | null;
  isSuperAdmin: boolean;
};

/**
 * Leadhood Tenants desk: the workspaces that use Leadhood, their trial / plan, and the
 * "Contact Leadhood" requests they raise when locked. Used by owners and admins of the Leadhood
 * workspace (System Console → Sales funnel) and by super admins.
 */
@Injectable()
export class TenantsService {
  private readonly logger = new Logger(TenantsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly billing: BillingService,
    private readonly funnel: SalesFunnelService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
    return this.db.execute(query) as unknown as Promise<T[]>;
  }

  /** Owner/admin of the Leadhood workspace, or a super admin. */
  async canUseDesk(actor: DeskActor): Promise<boolean> {
    if (actor.isSuperAdmin) return true;
    if (
      !actor.organizationId ||
      !['owner', 'admin'].includes(String(actor.role || '').toLowerCase())
    )
      return false;
    const salesOrg = (await this.funnel.getSettings()).organizationId;
    return !!salesOrg && salesOrg === actor.organizationId;
  }

  async assertDesk(actor: DeskActor) {
    if (!(await this.canUseDesk(actor))) {
      throw new ForbiddenException(
        'Only owners and admins of the Leadhood workspace can manage tenants.',
      );
    }
  }

  private async salesOrgId() {
    return (await this.funnel.getSettings()).organizationId;
  }

  /** Every live workspace except Leadhood's own, newest first, with owner and open requests. */
  async list(actor: DeskActor) {
    await this.assertDesk(actor);
    const salesOrg = await this.salesOrgId();
    const [orgs, owners, open] = await Promise.all([
      this.rows<{
        id: string;
        name: string;
        slug: string;
        created_at: string;
        settings: Record<string, any>;
      }>(sql`
        SELECT o.id, coalesce(nullif(trim(bp.company_name), ''), o.slug) AS name, o.slug, o.created_at, o.settings
        FROM organizations o
        LEFT JOIN business_profiles bp ON bp.organization_id = o.id
        WHERE o.deleted_at IS NULL
        ORDER BY o.created_at DESC`),
      this.rows<{
        org: string;
        name: string;
        email: string;
        phone: string | null;
      }>(sql`
        SELECT m.organization_id AS org, u.name, u.email, u.profile->>'whatsappNumber' AS phone
        FROM organization_memberships m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
        WHERE m.role = 'owner' ORDER BY m.created_at`),
      this.rows<{ org: string; n: number; last: string }>(sql`
        SELECT organization_id AS org, count(*)::int AS n, max(created_at) AS last
        FROM tenant_requests WHERE status = 'open' GROUP BY 1`),
    ]);
    const ownerOf = new Map<
      string,
      { name: string; email: string; phone: string | null }
    >();
    for (const o of owners)
      if (!ownerOf.has(o.org))
        ownerOf.set(o.org, { name: o.name, email: o.email, phone: o.phone });
    const openOf = new Map(
      open.map((r) => [
        r.org,
        { count: Number(r.n), lastAt: new Date(r.last).toISOString() },
      ]),
    );
    return {
      tenants: orgs
        .filter((o) => o.id !== salesOrg)
        .map((o) => {
          const settings = o.settings || {};
          const subscription = resolveSubscription(settings);
          const billing =
            settings.billing && typeof settings.billing === 'object'
              ? settings.billing
              : null;
          return {
            id: o.id,
            name: o.name,
            slug: o.slug,
            createdAt: new Date(o.created_at).toISOString(),
            subscription,
            locked: isSubscriptionLocked(subscription),
            owner: ownerOf.get(o.id) ?? null,
            billing: billing
              ? {
                  plan: billing.plan ?? null,
                  status: billing.status ?? null,
                  customPlanName:
                    billing.custom?.name ??
                    billing.pendingChange?.custom?.name ??
                    null,
                  customPlanWaiting:
                    (billing.plan === 'custom' &&
                      billing.status === 'created') ||
                    (billing.pendingChange?.plan === 'custom' &&
                      !billing.pendingChange?.claimedAt),
                }
              : null,
            openRequests: openOf.get(o.id)?.count ?? 0,
            lastRequestAt: openOf.get(o.id)?.lastAt ?? null,
          };
        }),
    };
  }

  async requests(actor: DeskActor, status: unknown) {
    await this.assertDesk(actor);
    const st = status === 'done' || status === 'all' ? status : 'open';
    const rows = await this.rows<{
      id: string;
      organization_id: string;
      org_name: string;
      kind: string;
      message: string;
      status: string;
      note: string | null;
      lead_id: string | null;
      created_at: string;
      handled_at: string | null;
      user_name: string | null;
      user_email: string | null;
      user_phone: string | null;
      handled_by_name: string | null;
    }>(sql`
      SELECT r.id, r.organization_id, coalesce(nullif(trim(bp.company_name), ''), o.slug) AS org_name,
        r.kind, r.message, r.status, r.note, r.lead_id, r.created_at, r.handled_at,
        u.name AS user_name, u.email AS user_email, u.profile->>'whatsappNumber' AS user_phone,
        h.name AS handled_by_name
      FROM tenant_requests r
      JOIN organizations o ON o.id = r.organization_id
      LEFT JOIN business_profiles bp ON bp.organization_id = o.id
      LEFT JOIN users u ON u.id = r.user_id
      LEFT JOIN users h ON h.id = r.handled_by
      WHERE ${st === 'all' ? sql`true` : sql`r.status = ${st}`}
      ORDER BY r.created_at DESC
      LIMIT 200`);
    return {
      requests: rows.map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        organizationName: r.org_name,
        kind: r.kind,
        message: r.message,
        status: r.status,
        note: r.note,
        leadId: r.lead_id,
        createdAt: new Date(r.created_at).toISOString(),
        handledAt: r.handled_at ? new Date(r.handled_at).toISOString() : null,
        handledBy: r.handled_by_name,
        from: r.user_name
          ? { name: r.user_name, email: r.user_email, phone: r.user_phone }
          : null,
      })),
    };
  }

  private async tenantOrg(tenantId: string) {
    const [org] = await this.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations)
      .where(
        and(
          eq(organizations.id, tenantId),
          sql`${organizations.deletedAt} IS NULL`,
        ),
      )
      .limit(1);
    if (!org) throw new NotFoundException('Workspace not found');
    return org;
  }

  /** Add trial days (from the current trial end when it is still ahead, else from now). */
  async extendTrial(
    actor: DeskActor,
    tenantId: string,
    daysRaw: unknown,
    note?: unknown,
  ) {
    await this.assertDesk(actor);
    const days = Number(daysRaw);
    if (!Number.isFinite(days) || days <= 0 || days > MAX_TRIAL_DAYS) {
      throw new BadRequestException(
        `Days must be between 1 and ${MAX_TRIAL_DAYS} (0.5 = 12 hours).`,
      );
    }
    const org = await this.tenantOrg(tenantId);
    const settings = org.settings || {};
    if (resolveSubscription(settings).status === 'active') {
      throw new BadRequestException(
        'This workspace already has an active plan.',
      );
    }
    let subscription: Record<string, any>;
    try {
      subscription = applyAdminSubscriptionChange(settings.subscription, {
        trialDays: days,
      });
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    await this.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || jsonb_build_object('subscription', ${JSON.stringify(subscription)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, tenantId));
    await this.closeOpen(
      tenantId,
      actor.userId,
      typeof note === 'string' && note.trim()
        ? note.trim()
        : `Trial extended by ${days} day(s)`,
    );
    return {
      id: tenantId,
      subscription: resolveSubscription({ ...settings, subscription }),
    };
  }

  /**
   * End the free trial now: status expired and the trial end set to now, so the workspace locks and
   * the owner sees the pay screen. The plan is kept. Not for a workspace with an active plan.
   */
  async endTrial(actor: DeskActor, tenantId: string, note?: unknown) {
    await this.assertDesk(actor);
    const org = await this.tenantOrg(tenantId);
    const settings = org.settings || {};
    const current = resolveSubscription(settings);
    if (current.status === 'active') {
      throw new BadRequestException(
        'This workspace already has an active plan.',
      );
    }
    if (
      current.status === 'suspended' ||
      current.status === 'pending_payment'
    ) {
      throw new BadRequestException('This workspace is not on a trial.');
    }
    let subscription: Record<string, any>;
    try {
      subscription = applyAdminSubscriptionChange(settings.subscription, {
        status: 'expired',
      });
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    await this.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || jsonb_build_object('subscription', ${JSON.stringify(subscription)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, tenantId));
    await this.closeOpen(
      tenantId,
      actor.userId,
      typeof note === 'string' && note.trim()
        ? note.trim()
        : 'Trial ended early',
    );
    return {
      id: tenantId,
      subscription: resolveSubscription({ ...settings, subscription }),
    };
  }

  /** A plan priced for this workspace; it then sees only this plan on its lock screen and billing page. */
  async customPlan(
    actor: DeskActor,
    tenantId: string,
    input: Record<string, unknown>,
  ) {
    await this.assertDesk(actor);
    await this.tenantOrg(tenantId);
    const result = await this.billing.createCustomPlanLink(
      tenantId,
      input ?? {},
    );
    await this.closeOpen(
      tenantId,
      actor.userId,
      `Custom plan made: ${result.plan.name}`,
    );
    return result;
  }

  async closeRequest(actor: DeskActor, requestId: string, note: unknown) {
    await this.assertDesk(actor);
    if (!/^[0-9a-f-]{36}$/i.test(requestId))
      throw new BadRequestException('requestId must be a request id');
    const [row] = await this.db
      .update(tenantRequests)
      .set({
        status: 'done',
        note:
          typeof note === 'string' && note.trim()
            ? note.trim().slice(0, 1000)
            : null,
        handledBy: actor.userId,
        handledAt: new Date(),
      })
      .where(eq(tenantRequests.id, requestId))
      .returning();
    if (!row) throw new NotFoundException('Request not found');
    return row;
  }

  private async closeOpen(tenantId: string, userId: string, note: string) {
    await this.db
      .update(tenantRequests)
      .set({ status: 'done', note, handledBy: userId, handledAt: new Date() })
      .where(
        and(
          eq(tenantRequests.organizationId, tenantId),
          eq(tenantRequests.status, 'open'),
        ),
      );
  }

  // ── The locked workspace's side ──

  async myRequest(organizationId: string) {
    const [row] = await this.db
      .select()
      .from(tenantRequests)
      .where(
        and(
          eq(tenantRequests.organizationId, organizationId),
          eq(tenantRequests.status, 'open'),
        ),
      )
      .orderBy(desc(tenantRequests.createdAt))
      .limit(1);
    return {
      request: row
        ? {
            id: row.id,
            createdAt: row.createdAt.toISOString(),
            status: row.status,
          }
        : null,
    };
  }

  /** "Contact Leadhood": a request on the Tenants page, a lead in the Leadhood workspace, a ping to its team. */
  async raise(organizationId: string, userId: string, messageRaw: unknown) {
    const message =
      typeof messageRaw === 'string' ? messageRaw.trim().slice(0, 1000) : '';
    const [recent] = await this.db
      .select()
      .from(tenantRequests)
      .where(
        and(
          eq(tenantRequests.organizationId, organizationId),
          eq(tenantRequests.status, 'open'),
          gt(tenantRequests.createdAt, new Date(Date.now() - REPEAT_WINDOW_MS)),
        ),
      )
      .limit(1);
    if (recent)
      return {
        request: {
          id: recent.id,
          createdAt: recent.createdAt.toISOString(),
          status: recent.status,
        },
        repeated: true,
      };

    const [info] = await this.rows<{
      org_name: string;
      name: string | null;
      email: string | null;
      phone: string | null;
    }>(sql`
      SELECT coalesce(nullif(trim(bp.company_name), ''), o.slug) AS org_name,
        u.name, u.email, u.profile->>'whatsappNumber' AS phone
      FROM organizations o
      LEFT JOIN business_profiles bp ON bp.organization_id = o.id
      LEFT JOIN users u ON u.id = ${userId}
      WHERE o.id = ${organizationId}`);
    if (!info) throw new NotFoundException('Workspace not found');

    const leadId = await this.funnel.contactRequested({
      organizationId,
      organizationName: info.org_name,
      name: info.name || info.org_name,
      email: info.email,
      phone: info.phone,
      message,
    });
    const [row] = await this.db
      .insert(tenantRequests)
      .values({ organizationId, userId, kind: 'contact', message, leadId })
      .returning();
    void this.notifyDesk(info.org_name, info.name, info.phone, message, row.id);
    return {
      request: {
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        status: row.status,
      },
      repeated: false,
    };
  }

  private async notifyDesk(
    orgName: string,
    name: string | null,
    phone: string | null,
    message: string,
    requestId: string,
  ) {
    try {
      const salesOrg = await this.salesOrgId();
      if (!salesOrg) {
        this.logger.warn(
          `Contact request from ${orgName}: no Leadhood workspace set (System Console → Sales funnel)`,
        );
        return;
      }
      const team = await this.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.userId))
        .where(
          and(
            eq(organizationMemberships.organizationId, salesOrg),
            inArray(organizationMemberships.role, ['owner', 'admin']),
            sql`${organizationMemberships.blockedAt} IS NULL`,
            sql`${users.deletedAt} IS NULL`,
          ),
        );
      const who = [name, phone].filter(Boolean).join(', ');
      for (const m of team) {
        await this.notifications.createNotification(
          salesOrg,
          m.userId,
          `${orgName} wants to talk to Leadhood`,
          `${who ? `${who}: ` : ''}${message || 'Trial or plan ended — asked Leadhood to get in touch.'}`,
          'workflow_alert',
          { link: '/dashboard/tenants', tenantRequestId: requestId },
        );
      }
    } catch (err: any) {
      this.logger.error(`Contact request ping failed: ${err.message}`);
    }
  }
}
