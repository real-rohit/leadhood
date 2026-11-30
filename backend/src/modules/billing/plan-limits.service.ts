import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, not, like, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  invitations,
  organizationMemberships,
  organizations,
  users,
  whatsappInstances,
} from '../../core/database/schema/index.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';
import { BILLING_PLANS } from './billing-plans.js';
import { parseOrgBilling } from './billing.util.js';

export type PlanLimits = { plan: string; users: number | null; whatsappNumbers: number | null };

/**
 * What the org's plan allows. Plans bought online (Starter/Growth) and trials (at Growth size)
 * have limits; plans Leadhood set by hand (custom, Business deals, older workspaces) have none.
 */
export function planLimitsFromSettings(settings: Record<string, any> | null | undefined): PlanLimits {
  const sub = resolveSubscription(settings);
  const billing = parseOrgBilling(settings?.billing);
  const boughtOnline = !!billing;
  if (billing?.plan === 'custom' && billing.custom && sub.plan === 'custom') {
    return { plan: 'custom', users: billing.custom.users, whatsappNumbers: billing.custom.whatsappNumbers };
  }
  const plan = sub.plan === 'trial' ? 'growth' : boughtOnline ? sub.plan : 'custom';
  if (plan === 'starter' || plan === 'growth' || plan === 'business') {
    return { plan: sub.plan, users: BILLING_PLANS[plan].users, whatsappNumbers: BILLING_PLANS[plan].whatsappNumbers };
  }
  return { plan: sub.plan, users: null, whatsappNumbers: null };
}

@Injectable()
export class PlanLimitsService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async limits(organizationId: string): Promise<PlanLimits> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return planLimitsFromSettings((org?.settings || {}) as Record<string, any>);
  }

  /** Seats in use: active members plus invites still waiting to be accepted. */
  async usage(organizationId: string) {
    const [[members], [invites], [numbers]] = await Promise.all([
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.userId))
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            isNull(organizationMemberships.blockedAt),
            eq(users.status, 'active'),
            isNull(users.deletedAt),
          ),
        ),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(invitations)
        .where(
          and(
            eq(invitations.organizationId, organizationId),
            eq(invitations.status, 'pending'),
            gt(invitations.expiresAt, new Date()),
          ),
        ),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.organizationId, organizationId),
            not(like(whatsappInstances.providerInstanceId, 'playground_instance_%')),
          ),
        ),
    ]);
    return {
      users: members?.n ?? 0,
      pendingInvites: invites?.n ?? 0,
      whatsappNumbers: numbers?.n ?? 0,
    };
  }

  /** Before an invite or a direct add: one more seat must fit the plan. */
  async assertCanAddMember(organizationId: string) {
    const limits = await this.limits(organizationId);
    if (limits.users === null) return;
    const usage = await this.usage(organizationId);
    if (usage.users + usage.pendingInvites + 1 > limits.users) {
      throw new ForbiddenException(
        `Your plan allows ${limits.users} users (including pending invites). Upgrade in Settings → Plan & Billing to add more.`,
      );
    }
  }

  /** Before a new WhatsApp number is added. */
  async assertCanAddWhatsappNumber(organizationId: string) {
    const limits = await this.limits(organizationId);
    if (limits.whatsappNumbers === null) return;
    const usage = await this.usage(organizationId);
    if (usage.whatsappNumbers + 1 > limits.whatsappNumbers) {
      throw new ForbiddenException(
        `Your plan allows ${limits.whatsappNumbers} WhatsApp number${limits.whatsappNumbers === 1 ? '' : 's'}. Upgrade in Settings → Plan & Billing to add more.`,
      );
    }
  }
}
