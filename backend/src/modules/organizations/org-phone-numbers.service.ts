import { BadRequestException, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import {
  hideOrgPhoneContacts,
  orgPhoneKey,
  orgPhoneKeys,
  restoreOrgPhoneContacts,
  type OrgPhoneHideResult,
} from './org-phone-hide.util.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { users } from '../../core/database/schema/users.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import {
  readExtraOrgPhones,
  type OrgExtraPhone,
} from '../leads/utils/org-internal-phones.loader.js';
import { memberWhatsappNumbers } from '../../shared/utils/member-phones.util.js';

const MAX_EXTRA = 500;

/**
 * Settings → Organization Phone Numbers: the org's own numbers (team members,
 * connected WhatsApp numbers, and extra ones the owner adds). The CRM never treats
 * these as customers — no lead, no chat, no AI, no call recording or call log.
 */
@Injectable()
export class OrgPhoneNumbersService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async list(organizationId: string) {
    const [members, instances, [org]] = await Promise.all([
      this.db
        .select({
          userId: users.id,
          name: users.name,
          role: organizationMemberships.role,
          profile: users.profile,
        })
        .from(users)
        .innerJoin(organizationMemberships, eq(users.id, organizationMemberships.userId))
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            isNull(users.deletedAt),
          ),
        ),
      this.db
        .select({
          id: whatsappInstances.id,
          name: whatsappInstances.name,
          phone: whatsappInstances.phoneNumber,
          providerInstanceId: whatsappInstances.providerInstanceId,
        })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, organizationId)),
      this.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1),
    ]);
    const team = members
      .map((m) => ({
        userId: m.userId,
        name: m.name,
        role: m.role,
        phone: typeof m.profile?.whatsappNumber === 'string' ? m.profile.whatsappNumber.trim() : '',
        extraPhones: memberWhatsappNumbers(m.profile).slice(
          typeof m.profile?.whatsappNumber === 'string' && m.profile.whatsappNumber.trim() ? 1 : 0,
        ),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const whatsappNumbers = instances
      .filter(
        (i) =>
          !(i.providerInstanceId || '').startsWith('playground_instance_') &&
          i.name !== 'Playground Dummy Instance',
      )
      .map((i) => ({ id: i.id, name: i.name, phone: i.phone || '' }));
    return {
      team,
      whatsappNumbers,
      extra: readExtraOrgPhones(org?.settings),
      howItWorks:
        'These numbers are your own organization. Leadhood never treats them as customers: no lead, no chat, no AI reply, no call recording or call log. ' +
        'Team numbers come from each member’s WhatsApp number (Team & Roles); connected WhatsApp numbers are included automatically.',
    };
  }

  /**
   * Replace the extra numbers list. Numbers that are new on the list also get their existing
   * chats, leads and tasks hidden; returns how many.
   */
  async setExtra(
    organizationId: string,
    input: Array<{ phone?: unknown; label?: unknown }>,
    performedById: string | null = null,
  ) {
    if (!Array.isArray(input)) throw new BadRequestException('numbers must be a list');
    if (input.length > MAX_EXTRA) {
      throw new BadRequestException(`At most ${MAX_EXTRA} extra numbers`);
    }
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    // Keyed like the hide: a different country code is a different number.
    const previous = new Map(
      readExtraOrgPhones(org?.settings).map((p) => [orgPhoneKey(p.phone) ?? p.phone, p]),
    );
    const seen = new Set<string>();
    const next: OrgExtraPhone[] = [];
    for (const row of input) {
      const raw = String(row?.phone ?? '').trim();
      const digits = raw.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 13) {
        throw new BadRequestException(`"${raw}" is not a phone number (10–13 digits)`);
      }
      const key = orgPhoneKey(digits) ?? digits;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = String(row?.label ?? '').trim().slice(0, 80) || null;
      next.push({
        phone: digits,
        label,
        addedAt: previous.get(key)?.addedAt ?? new Date().toISOString(),
      });
    }
    await this.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ internalPhoneNumbers: next })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    // Newly added numbers: hide their existing chats, leads and tasks (same as Block contact).
    const added = next.filter((p) => !previous.has(orgPhoneKey(p.phone) ?? p.phone));
    const hidden = await this.hideExistingForPhones(
      organizationId,
      added.map((p) => p.phone),
      performedById,
      false,
      'extra number',
    );
    // Numbers taken off the list: what they hid comes back (unless another org number has it).
    const removed = [...previous.entries()].filter(([key]) => !seen.has(key)).map(([, p]) => p.phone);
    const restored = await restoreOrgPhoneContacts(this.db, organizationId, removed, {
      realtime: this.realtimeGateway,
    });
    return { extra: next, hidden, restored };
  }

  /**
   * Hide (soft delete, like Block contact) the existing chats, leads and tasks of these phones in
   * this org. Used when a number becomes an org number (extra list, member number, WhatsApp number).
   */
  hideExistingForPhones(
    organizationId: string,
    phones: Array<string | null | undefined>,
    performedById: string | null = null,
    dryRun = false,
    source = 'org number',
  ): Promise<OrgPhoneHideResult> {
    return hideOrgPhoneContacts(this.db, organizationId, phones, {
      performedById,
      dryRun,
      source,
      realtime: dryRun ? null : this.realtimeGateway,
    });
  }

  /** Every current org number: team (main + extra), connected WhatsApp (no playground) and extra. */
  async allOrgPhones(organizationId: string): Promise<string[]> {
    const data = await this.list(organizationId);
    return [
      ...data.team.flatMap((m) => [m.phone, ...m.extraPhones]),
      ...data.whatsappNumbers.map((w) => w.phone),
      ...data.extra.map((e) => e.phone),
    ].filter(Boolean);
  }

  /**
   * One-click "Clean up existing chats and leads": hide what is still open on ANY current org
   * number (e.g. chats and leads created before the number was added). dryRun only counts.
   */
  async cleanupExisting(
    organizationId: string,
    performedById: string | null = null,
    dryRun = false,
  ) {
    const phones = await this.allOrgPhones(organizationId);
    const result = await this.hideExistingForPhones(
      organizationId,
      phones,
      performedById,
      dryRun,
      'cleanup',
    );
    return { dryRun, numbers: orgPhoneKeys(phones).length, ...result };
  }
}
