import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, ne, or } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { emailMarketingSettings } from '../../../core/database/schema/email_marketing.js';
import { emailAddresses, emailDomains } from '../../../core/database/schema/email.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { orgDocumentSettings } from '../../../core/database/schema/documents.js';
import { readOrgSettings } from '../../documents/document-presets.util.js';
import { isAgent } from '../../../core/auth/rbac/scope.util.js';
import { clampRate } from '../utils/email-delivery.util.js';

/** Who is acting: the signed-in member (web) or the MCP / AI actor (same rules). */
export type EmailMarketingActor = {
  organizationId: string;
  userId: string | null;
  role: string;
  /** AI Employees v2: set when an AI employee acts. */
  employeeId?: string | null;
};

/** Owner / admin / manager run campaigns; agents may view, write templates and their own drafts. */
export function canSendEmailMarketing(role: string | undefined | null): boolean {
  return !!role && !isAgent(role);
}

export function assertCanSend(actor: EmailMarketingActor, what = 'send email campaigns'): void {
  if (!canSendEmailMarketing(actor.role)) {
    throw new ForbiddenException(`Agents cannot ${what}. Ask the owner or a manager.`);
  }
}

export type EmailMarketingSettingsView = {
  businessName: string;
  postalAddress: string;
  footerNote: string;
  defaultFromAddressId: string | null;
  sendRatePerMinute: number;
  consentMode: 'opt_out' | 'opt_in_only';
  /** Cold email to Prospecting lists is on for this org (owner confirmed a lawful basis). */
  coldEnabled: boolean;
  coldConfirmedAt: string | null;
  /** Where business name / address came from when not saved yet. */
  suggested: { businessName: string; postalAddress: string };
};

export type FromAddress = { id: string; address: string; displayName: string | null };

@Injectable()
export class EmailMarketingSettingsService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async get(organizationId: string): Promise<EmailMarketingSettingsView> {
    const [row] = await this.db
      .select()
      .from(emailMarketingSettings)
      .where(eq(emailMarketingSettings.organizationId, organizationId));
    const suggested = await this.suggested(organizationId);
    return {
      businessName: row?.businessName || suggested.businessName,
      postalAddress: row?.postalAddress || suggested.postalAddress,
      footerNote: row?.footerNote || '',
      defaultFromAddressId: row?.defaultFromAddressId || null,
      sendRatePerMinute: clampRate(row?.sendRatePerMinute ?? 60),
      consentMode: row?.consentMode === 'opt_in_only' ? 'opt_in_only' : 'opt_out',
      coldEnabled: row?.coldEnabled ?? false,
      coldConfirmedAt: row?.coldConfirmedAt?.toISOString() ?? null,
      suggested,
    };
  }

  private async suggested(organizationId: string) {
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const [doc] = await this.db
      .select({ value: orgDocumentSettings.value })
      .from(orgDocumentSettings)
      .where(eq(orgDocumentSettings.organizationId, organizationId));
    const firms = readOrgSettings(doc?.value);
    const firm = firms.firms.find((f) => f.id === firms.defaultFirmId) || firms.firms[0];
    return {
      businessName: (firm?.companyName || profile?.name || '').trim(),
      postalAddress: (firm?.address || '').trim(),
    };
  }

  async update(actor: EmailMarketingActor, patch: Record<string, unknown>) {
    assertCanSend(actor, 'change email marketing settings');
    const str = (k: string, max: number) =>
      patch[k] === undefined ? undefined : patch[k] === null ? null : String(patch[k]).trim().slice(0, max);
    const values: Record<string, unknown> = { updatedAt: new Date() };
    const businessName = str('businessName', 255);
    if (businessName !== undefined) values.businessName = businessName;
    const postalAddress = str('postalAddress', 1000);
    if (postalAddress !== undefined) values.postalAddress = postalAddress;
    const footerNote = str('footerNote', 500);
    if (footerNote !== undefined) values.footerNote = footerNote;
    if (patch.sendRatePerMinute !== undefined) values.sendRatePerMinute = clampRate(patch.sendRatePerMinute);
    if (patch.consentMode !== undefined) {
      if (patch.consentMode !== 'opt_out' && patch.consentMode !== 'opt_in_only') {
        throw new BadRequestException('consentMode must be opt_out or opt_in_only');
      }
      values.consentMode = patch.consentMode;
    }
    if (patch.defaultFromAddressId !== undefined) {
      const id = patch.defaultFromAddressId ? String(patch.defaultFromAddressId) : null;
      if (id) await this.requireFromAddress(actor.organizationId, id);
      values.defaultFromAddressId = id;
    }
    await this.db
      .insert(emailMarketingSettings)
      .values({ organizationId: actor.organizationId, ...values } as any)
      .onConflictDoUpdate({ target: emailMarketingSettings.organizationId, set: values as any });
    return this.get(actor.organizationId);
  }

  /** Org addresses that may send campaigns: active, on an active domain that is verified for sending. */
  async listFromAddresses(organizationId: string): Promise<FromAddress[]> {
    return this.db
      .select({ id: emailAddresses.id, address: emailAddresses.address, displayName: emailAddresses.displayName })
      .from(emailAddresses)
      .innerJoin(emailDomains, eq(emailDomains.id, emailAddresses.domainId))
      .where(
        and(
          eq(emailAddresses.organizationId, organizationId),
          eq(emailAddresses.active, true),
          eq(emailAddresses.adminOnly, false),
          ne(emailAddresses.kind, 'forward'),
          eq(emailDomains.active, true),
          or(eq(emailDomains.sendOnly, false), isNotNull(emailDomains.verifiedAt)),
        ),
      )
      .orderBy(emailAddresses.address);
  }

  async requireFromAddress(organizationId: string, id: string): Promise<FromAddress> {
    const list = await this.listFromAddresses(organizationId);
    const hit = list.find((a) => a.id === id);
    if (!hit) {
      throw new BadRequestException(
        'That sender address is not ready to send (pick an active address on a verified domain in Settings → Email).',
      );
    }
    return hit;
  }
}
