import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { emailAddresses, emailDomains } from '../../../core/database/schema/email.js';
import {
  emailCampaignRecipients,
  emailCampaigns,
  emailMarketingSettings,
} from '../../../core/database/schema/email_marketing.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { users } from '../../../core/database/schema/users.js';
import { resolveOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { coldSendingOn, startOfLocalDay, warmupCap } from '../utils/cold-email.util.js';
import { EmailMarketingSettingsService, type EmailMarketingActor } from './email-marketing-settings.service.js';

const OWNER_ROLES = new Set(['owner', 'admin', 'super_admin']);

function assertOwner(actor: EmailMarketingActor) {
  if (!OWNER_ROLES.has(String(actor.role || '')))
    throw new ForbiddenException('Only the owner or an admin can change cold email settings.');
}

/**
 * Cold email to Prospecting lists (docs/prospecting-pipeline-plan.md, phase 2): the org's switch
 * with the owner's lawful-basis confirmation, which domains are for cold mail, and each sender's
 * warm-up. Sending itself also needs the server switch (COLD_EMAIL_SENDING=on).
 */
@Injectable()
export class ColdEmailService {
  constructor(
    private readonly database: DatabaseService,
    private readonly settings: EmailMarketingSettingsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async timezoneOf(organizationId: string): Promise<string> {
    const [o] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveOrgTimezone((o?.settings ?? null) as Record<string, any> | null);
  }

  /** Is this sender address on a domain marked for cold mail? */
  async isColdAddress(organizationId: string, addressId: string | null | undefined): Promise<boolean> {
    if (!addressId) return false;
    const [row] = await this.db
      .select({ purpose: emailDomains.purpose })
      .from(emailAddresses)
      .innerJoin(emailDomains, eq(emailDomains.id, emailAddresses.domainId))
      .where(and(eq(emailAddresses.id, addressId), eq(emailAddresses.organizationId, organizationId)))
      .limit(1);
    return row?.purpose === 'cold';
  }

  /** Cold mails this address sent since the start of the local day. */
  async sentToday(organizationId: string, addressId: string, timeZone: string, now = new Date()): Promise<number> {
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(emailCampaignRecipients)
      .innerJoin(emailCampaigns, eq(emailCampaigns.id, emailCampaignRecipients.campaignId))
      .where(
        and(
          eq(emailCampaignRecipients.organizationId, organizationId),
          eq(emailCampaigns.kind, 'cold'),
          eq(emailCampaigns.fromAddressId, addressId),
          gte(emailCampaignRecipients.sentAt, startOfLocalDay(now, timeZone)),
        ),
      );
    return Number(n);
  }

  /** Mails this address may still send to prospects today (warm-up cap minus what went out). */
  async leftToday(organizationId: string, addressId: string, timeZone: string, now = new Date()) {
    const [a] = await this.db
      .select({ started: emailAddresses.coldWarmupStartedAt })
      .from(emailAddresses)
      .where(eq(emailAddresses.id, addressId))
      .limit(1);
    const cap = warmupCap(a?.started ?? null, now);
    const sent = await this.sentToday(organizationId, addressId, timeZone, now);
    return { cap, sent, left: Math.max(0, cap - sent) };
  }

  async markWarmupStarted(addressId: string) {
    await this.db
      .update(emailAddresses)
      .set({ coldWarmupStartedAt: new Date() })
      .where(and(eq(emailAddresses.id, addressId), sql`${emailAddresses.coldWarmupStartedAt} is null`));
  }

  /** Everything the Cold email card shows. */
  async status(organizationId: string) {
    const s = await this.settings.get(organizationId);
    const [row] = await this.db
      .select({ by: emailMarketingSettings.coldConfirmedBy })
      .from(emailMarketingSettings)
      .where(eq(emailMarketingSettings.organizationId, organizationId));
    const [who] = row?.by
      ? await this.db.select({ name: users.name }).from(users).where(eq(users.id, row.by)).limit(1)
      : [];
    const domains = await this.db
      .select({
        id: emailDomains.id,
        domain: emailDomains.domain,
        purpose: emailDomains.purpose,
        sendOnly: emailDomains.sendOnly,
        verifiedAt: emailDomains.verifiedAt,
        active: emailDomains.active,
      })
      .from(emailDomains)
      .where(eq(emailDomains.organizationId, organizationId))
      .orderBy(emailDomains.domain);
    const coldIds = domains.filter((d) => d.purpose === 'cold').map((d) => d.id);
    const senders = coldIds.length
      ? await this.db
          .select({ id: emailAddresses.id, address: emailAddresses.address, started: emailAddresses.coldWarmupStartedAt })
          .from(emailAddresses)
          .where(
            and(
              eq(emailAddresses.organizationId, organizationId),
              inArray(emailAddresses.domainId, coldIds),
              eq(emailAddresses.active, true),
              eq(emailAddresses.adminOnly, false),
            ),
          )
          .orderBy(emailAddresses.address)
      : [];
    const tz = await this.timezoneOf(organizationId);
    const ready = new Set((await this.settings.listFromAddresses(organizationId)).map((a) => a.id));
    return {
      /** The server switch: off = no cold mail leaves, whatever the org settings say. */
      sendingOn: coldSendingOn(),
      enabled: s.coldEnabled,
      confirmedAt: s.coldConfirmedAt,
      confirmedByName: who?.name ?? null,
      consentMode: s.consentMode,
      timezone: tz,
      domains: domains
        .filter((d) => d.active)
        .map((d) => ({ id: d.id, domain: d.domain, cold: d.purpose === 'cold', verified: !d.sendOnly || !!d.verifiedAt })),
      senders: await Promise.all(
        senders.map(async (a) => {
          const today = await this.leftToday(organizationId, a.id, tz);
          return {
            id: a.id,
            address: a.address,
            ready: ready.has(a.id),
            warmupStartedAt: a.started?.toISOString() ?? null,
            capToday: today.cap,
            sentToday: today.sent,
          };
        }),
      ),
    };
  }

  /** Turn cold email on (needs confirm: the owner's lawful-basis statement is recorded) or off. */
  async update(actor: EmailMarketingActor, patch: { enabled?: unknown; confirm?: unknown }) {
    assertOwner(actor);
    if (patch.enabled === undefined) return this.status(actor.organizationId);
    const on = patch.enabled === true;
    if (on && patch.confirm !== true)
      throw new BadRequestException('Confirm that you have a lawful basis to email the people in your prospect lists.');
    const values = on
      ? { coldEnabled: true, coldConfirmedBy: actor.userId, coldConfirmedAt: new Date(), updatedAt: new Date() }
      : { coldEnabled: false, updatedAt: new Date() };
    await this.db
      .insert(emailMarketingSettings)
      .values({ organizationId: actor.organizationId, ...values } as any)
      .onConflictDoUpdate({ target: emailMarketingSettings.organizationId, set: values as any });
    return this.status(actor.organizationId);
  }

  /** Mark one of the org's own domains as a cold-mail domain (or back to general). */
  async setDomainCold(actor: EmailMarketingActor, domainId: string, cold: boolean) {
    assertOwner(actor);
    const [d] = await this.db
      .select({ id: emailDomains.id })
      .from(emailDomains)
      .where(and(eq(emailDomains.id, domainId), eq(emailDomains.organizationId, actor.organizationId), isNotNull(emailDomains.organizationId)))
      .limit(1);
    if (!d) throw new NotFoundException('Domain not found');
    await this.db
      .update(emailDomains)
      .set({ purpose: cold ? 'cold' : 'general', updatedAt: new Date() })
      .where(eq(emailDomains.id, domainId));
    return this.status(actor.organizationId);
  }
}
