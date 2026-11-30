import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import { messengerInstances } from '../../core/database/schema/messenger.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { normalizeDefaultCountryCode } from '../leads/utils/phone.util.js';
import { MetaAdsGraphClient } from '../meta-ads/meta-ads-graph.client.js';
import { MetaTokenService, unifiedTokenFor } from '../meta-connection/meta-token.service.js';
import { setConnectionMetaKey } from '../meta-ads/meta-ads-metadata.util.js';
import { META_CLOUD_PROVIDER } from '../evolution/providers/meta-cloud-env.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import { WhatsappTemplatesService } from '../evolution/services/whatsapp-templates.service.js';
import {
  mergeLeadFormSettings,
  readLeadFormSettings,
  type LeadFormSettings,
  type LeadFormSettingsPatch,
} from './meta-leadgen.util.js';

const SETTINGS_KEY = 'leadFormSettings';
const WEBHOOK_KEY = 'leadgenWebhook';

/** How the first message is sent from a WhatsApp number: by its provider. */
export type AutoReplyKind = 'doubletick_template' | 'meta_template' | 'text';

export function autoReplyKindFor(provider: string | null | undefined): AutoReplyKind {
  if (provider === 'doubletick') return 'doubletick_template';
  if (provider === META_CLOUD_PROVIDER) return 'meta_template';
  return 'text';
}

/**
 * Per-org "Meta lead forms" settings: create a CRM lead from every form submission, and the first
 * WhatsApp message ("Lead form auto-reply"). Saved under meta_ads_connections.metadata, next to the
 * form mapping. Both are off until the owner turns them on.
 */
@Injectable()
export class MetaLeadgenSettingsService {
  private readonly logger = new Logger(MetaLeadgenSettingsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly graph: MetaAdsGraphClient,
    private readonly templates: WhatsappTemplatesService,
    private readonly whatsapp: WhatsappInstancesService,
    @Optional() private readonly metaTokens?: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async connection(organizationId: string) {
    const [c] = await this.db
      .select({
        accessToken: metaAdsConnections.accessToken,
        pageId: metaAdsConnections.pageId,
        metadata: metaAdsConnections.metadata,
      })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    return c ?? null;
  }

  /** Settings and the org's default country code — what one ingest needs. */
  async context(organizationId: string): Promise<{
    settings: LeadFormSettings;
    defaultCountryCode: string;
  }> {
    const [conn, orgRows] = await Promise.all([
      this.connection(organizationId),
      this.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
    ]);
    const meta = (conn?.metadata ?? {}) as Record<string, any>;
    return {
      settings: readLeadFormSettings(meta[SETTINGS_KEY]),
      defaultCountryCode: normalizeDefaultCountryCode((orgRows[0]?.settings as { defaultCountryCode?: string } | null)?.defaultCountryCode),
    };
  }

  /** The Page whose forms this org uses: Meta Ads settings first, else the connected Messenger Page. */
  async pageIdFor(organizationId: string): Promise<string | null> {
    const conn = await this.connection(organizationId);
    if (conn?.pageId) return conn.pageId;
    const [inst] = await this.db
      .select({ pageId: messengerInstances.pageId })
      .from(messengerInstances)
      .where(eq(messengerInstances.organizationId, organizationId))
      .limit(1);
    return inst?.pageId || null;
  }

  /** Every org that uses this Page (Meta Ads settings or a Messenger instance). */
  async organizationsForPage(pageId: string): Promise<string[]> {
    const [ads, pages] = await Promise.all([
      this.db.select({ organizationId: metaAdsConnections.organizationId }).from(metaAdsConnections).where(eq(metaAdsConnections.pageId, pageId)),
      this.db.select({ organizationId: messengerInstances.organizationId }).from(messengerInstances).where(eq(messengerInstances.pageId, pageId)),
    ]);
    return [...new Set([...ads, ...pages].map((r) => r.organizationId))].slice(0, 5);
  }

  /**
   * Tokens that may read this Page's form leads, best first. The ONE place lead tokens are chosen:
   * the org's "Connect Meta" sign-in first (its Page token, then its business token), then the
   * older sources (token pasted in Meta Ads settings, the Messenger Page token).
   */
  async resolveLeadsToken(organizationId: string, pageId: string | null): Promise<string[]> {
    const tokens: string[] = [];
    const conn = await this.connection(organizationId);
    // A broken "Connect Meta" row must never take the old sources down with it.
    const unified = this.metaTokens ? await this.metaTokens.unified(organizationId).catch(() => null) : null;
    if (pageId) {
      const page = unifiedTokenFor(unified, { page: pageId });
      if (page) tokens.push(page.token);
    }
    const business = unifiedTokenFor(unified, 'leads')?.token ?? null;
    if (pageId) {
      for (const userToken of [...new Set([business, conn?.accessToken].filter((t): t is string => !!t))]) {
        // A Page token made from the business / ad-account / system-user token carries leads_retrieval.
        try {
          tokens.push(await this.graph.getPageAccessToken(pageId, userToken));
          break;
        } catch (err: any) {
          this.logger.warn(`No Page token from the Meta token for page ${pageId}: ${err?.message || err}`);
        }
      }
      const [inst] = await this.db
        .select({ token: messengerInstances.pageAccessToken })
        .from(messengerInstances)
        .where(and(eq(messengerInstances.organizationId, organizationId), eq(messengerInstances.pageId, pageId)))
        .limit(1);
      if (inst?.token) tokens.push(inst.token);
    }
    if (business) tokens.push(business);
    if (conn?.accessToken) tokens.push(conn.accessToken);
    return [...new Set(tokens)];
  }

  private async instances(organizationId: string) {
    const rows = await this.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        phoneNumber: whatsappInstances.phoneNumber,
        provider: whatsappInstances.provider,
        status: whatsappInstances.status,
        purpose: whatsappInstances.purpose,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId));
    return rows
      .filter((r) => r.purpose !== 'status_only')
      .map((r) => ({
        id: r.id,
        name: r.name,
        phoneNumber: r.phoneNumber,
        provider: r.provider,
        connected: r.status === 'CONNECTED',
        kind: autoReplyKindFor(r.provider),
      }));
  }

  /** Approved templates of one WhatsApp number (DoubleTick: synced copies; Cloud API: live from Meta). */
  async templatesFor(organizationId: string, instanceId: string) {
    const [instance] = await this.db
      .select({ id: whatsappInstances.id, provider: whatsappInstances.provider })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.id, instanceId), eq(whatsappInstances.organizationId, organizationId)))
      .limit(1);
    if (!instance) throw new BadRequestException('WhatsApp number not found');
    const kind = autoReplyKindFor(instance.provider);
    if (kind === 'doubletick_template') {
      const rows = await this.templates.list(organizationId, { instanceId, status: 'APPROVED' });
      return {
        kind,
        templates: rows.map((t) => ({
          id: t.id as string | null,
          name: t.name,
          language: t.language,
          bodyText: t.bodyText,
          variables: t.bodyVariables.length,
        })),
      };
    }
    if (kind === 'meta_template') {
      const { templates } = await this.whatsapp.listMetaTemplates(organizationId, instanceId);
      return {
        kind,
        templates: templates
          .filter((t: any) => String(t.status).toUpperCase() === 'APPROVED')
          .map((t: any) => ({
            id: null as string | null,
            name: String(t.name),
            language: String(t.language || 'en'),
            bodyText: (t.bodyText as string | null) || '',
            variables: new Set(String(t.bodyText || '').match(/\{\{\s*\d+\s*\}\}/g) ?? []).size,
          })),
      };
    }
    return { kind, templates: [] };
  }

  async get(organizationId: string) {
    const conn = await this.connection(organizationId);
    const meta = (conn?.metadata ?? {}) as Record<string, any>;
    const pageId = await this.pageIdFor(organizationId);
    const stats = (await this.db.execute(sql`
      select coalesce(ingest_status, 'not_processed') as status, count(*)::int as n, max(coalesce(ingested_at, created_at)) as last_at
      from meta_ad_attributions
      where organization_id = ${organizationId} and source = 'lead_ads'
        and coalesce(created_time, created_at) > now() - interval '7 days'
      group by 1
    `)) as unknown as { status: string; n: number; last_at: string | null }[];
    const last7Days: Record<string, number> = { created: 0, merged: 0, skipped: 0, not_processed: 0 };
    let lastReceivedAt: string | null = null;
    for (const r of Array.from(stats)) {
      last7Days[r.status] = r.n;
      const at = r.last_at ? new Date(r.last_at).toISOString() : null;
      if (at && (!lastReceivedAt || at > lastReceivedAt)) lastReceivedAt = at;
    }
    return {
      settings: readLeadFormSettings(meta[SETTINGS_KEY]),
      pageId,
      /** Result of the last try to subscribe the Page to real-time leads. */
      webhook: (meta[WEBHOOK_KEY] ?? null) as { ok: boolean; at: string; error?: string } | null,
      last7Days,
      lastReceivedAt,
      instances: await this.instances(organizationId),
      placeholders: ['{{name}}', '{{city}}'],
    };
  }

  async update(organizationId: string, patch: LeadFormSettingsPatch) {
    const conn = await this.connection(organizationId);
    const saved = readLeadFormSettings(((conn?.metadata ?? {}) as Record<string, any>)[SETTINGS_KEY]);
    const next = mergeLeadFormSettings(saved, patch ?? {});

    if (next.autoReply.enabled) await this.assertAutoReplyReady(organizationId, next);
    if (next.autoReply.enabled && !next.createLeads) {
      throw new BadRequestException('Turn on "Create leads from form submissions" first: the auto-reply goes to those leads');
    }

    // The settings live on the org's Meta Ads row; an org with only a Page connected gets an empty one.
    if (!conn) {
      await this.db.insert(metaAdsConnections).values({ organizationId }).onConflictDoNothing();
    }
    await setConnectionMetaKey(this.db, organizationId, SETTINGS_KEY, next);

    // Switching lead creation on: make sure the Page sends `leadgen` to our webhook.
    if (next.createLeads && !saved.createLeads) await this.subscribePage(organizationId);
    return this.get(organizationId);
  }

  /** Subscribe the org's Page to real-time form leads; the result is shown on the settings card. */
  async subscribePage(organizationId: string) {
    const pageId = await this.pageIdFor(organizationId);
    let result: { ok: boolean; error?: string } = { ok: false, error: 'No Facebook Page connected' };
    if (pageId) {
      const tokens = await this.resolveLeadsToken(organizationId, pageId);
      if (!tokens.length) result = { ok: false, error: 'No Page token: connect Meta Ads or the Facebook Page' };
      for (const token of tokens) {
        result = await this.graph.subscribePageLeadgen(pageId, token);
        if (result.ok) break;
      }
    }
    const saved = { ok: result.ok, at: new Date().toISOString(), ...(result.error ? { error: result.error } : {}) };
    await setConnectionMetaKey(this.db, organizationId, WEBHOOK_KEY, saved);
    return saved;
  }

  private async assertAutoReplyReady(organizationId: string, next: LeadFormSettings) {
    const a = next.autoReply;
    if (!a.whatsappInstanceId) throw new BadRequestException('Choose the WhatsApp number the auto-reply is sent from');
    const [instance] = await this.db
      .select({ id: whatsappInstances.id, provider: whatsappInstances.provider })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.id, a.whatsappInstanceId), eq(whatsappInstances.organizationId, organizationId)))
      .limit(1);
    if (!instance) throw new BadRequestException('WhatsApp number not found');
    const kind = autoReplyKindFor(instance.provider);
    if (kind === 'doubletick_template') {
      if (!a.templateId) throw new BadRequestException('Choose an approved template for the auto-reply');
      const template = await this.templates.get(organizationId, a.templateId);
      if (template.whatsappInstanceId !== instance.id) throw new BadRequestException('This template belongs to another WhatsApp number');
      if (template.status !== 'APPROVED') throw new BadRequestException(`Template "${template.name}" is ${template.status}, not approved yet`);
    } else if (kind === 'meta_template') {
      if (!a.templateName) throw new BadRequestException('Choose an approved template for the auto-reply');
    } else if (!a.text) {
      throw new BadRequestException('Write the first message for the auto-reply');
    }
  }
}
