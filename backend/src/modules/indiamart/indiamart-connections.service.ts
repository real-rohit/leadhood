import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomBytes } from 'crypto';
import { eq, desc } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  indiamartConnections,
  indiamartLeads,
} from '../../core/database/schema/indiamart.js';
import { leads } from '../../core/database/schema/leads.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { IndiamartPullClient } from './indiamart-pull.client.js';
import { IndiamartIngestService } from './indiamart-ingest.service.js';

export interface UpdateIndiamartConnectionDto {
  enabled?: boolean;
  apiKey?: string | null;
  pullIntervalMinutes?: number;
  acceptedQueryTypes?: string[];
  defaultStageId?: string | null;
  welcomeEnabled?: boolean;
  welcomeWhatsappInstanceId?: string | null;
  welcomeMessageText?: string | null;
  welcomeTemplateName?: string | null;
  welcomeTemplateLanguage?: string | null;
  welcomeTemplateBodyVars?: string[];
}

@Injectable()
export class IndiamartConnectionsService {
  private readonly logger = new Logger(IndiamartConnectionsService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly configService: ConfigService,
    private readonly pullClient: IndiamartPullClient,
    private readonly ingestService: IndiamartIngestService,
    @InjectQueue('indiamart-pull') private readonly pullQueue: Queue,
  ) {}

  private buildWebhookUrl(token: string): string {
    const backendUrl = (
      this.configService.get<string>('BACKEND_URL') ||
      this.configService.get<string>('API_PUBLIC_URL') ||
      ''
    ).replace(/\/$/, '');
    return `${backendUrl}/api/webhooks/indiamart/${token}`;
  }

  private sanitize(row: typeof indiamartConnections.$inferSelect) {
    const metadata = (row.metadata || {}) as Record<string, any>;
    return {
      id: row.id,
      organizationId: row.organizationId,
      enabled: row.enabled,
      // The IndiaMART CRM key never leaves the server (web app, app and MCP get only the masked
      // form); the settings form sends a new key only when one is typed.
      hasApiKey: Boolean(row.apiKey),
      apiKeyMasked: row.apiKey
        ? `${row.apiKey.slice(0, 4)}…${row.apiKey.slice(-4)}`
        : null,
      // The push URL is what the owner pastes into IndiaMART, so it stays; the bare token does not.
      webhookUrl: this.buildWebhookUrl(row.webhookToken),
      lastPullAt: row.lastPullAt,
      lastPullSummary: metadata.lastPullSummary || null,
      pullIntervalMinutes: row.pullIntervalMinutes,
      acceptedQueryTypes: row.acceptedQueryTypes || [
        'W',
        'B',
        'P',
        'BIZ',
        'WA',
      ],
      defaultStageId: row.defaultStageId,
      welcomeEnabled: row.welcomeEnabled,
      welcomeWhatsappInstanceId: row.welcomeWhatsappInstanceId,
      welcomeMessageText: row.welcomeMessageText,
      welcomeTemplateName: row.welcomeTemplateName,
      welcomeTemplateLanguage: row.welcomeTemplateLanguage,
      welcomeTemplateBodyVars: row.welcomeTemplateBodyVars || [],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async getOrCreate(organizationId: string) {
    const [existing] = await this.databaseService.db
      .select()
      .from(indiamartConnections)
      .where(eq(indiamartConnections.organizationId, organizationId))
      .limit(1);

    if (existing) {
      return this.sanitize(existing);
    }

    const webhookToken = randomBytes(24).toString('hex');
    const [created] = await this.databaseService.db
      .insert(indiamartConnections)
      .values({
        organizationId,
        webhookToken,
        enabled: false,
      })
      .returning();

    return this.sanitize(created);
  }

  async update(organizationId: string, dto: UpdateIndiamartConnectionDto) {
    await this.getOrCreate(organizationId);

    if (dto.pullIntervalMinutes != null) {
      const mins = Number(dto.pullIntervalMinutes);
      if (!Number.isFinite(mins) || mins < 5) {
        throw new BadRequestException(
          'pullIntervalMinutes must be at least 5 (IndiaMART rate limit)',
        );
      }
    }

    if (dto.welcomeWhatsappInstanceId) {
      const [wa] = await this.databaseService.db
        .select({ id: whatsappInstances.id })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.id, dto.welcomeWhatsappInstanceId))
        .limit(1);
      if (!wa) {
        throw new BadRequestException('WhatsApp instance not found');
      }
    }

    const patch: Partial<typeof indiamartConnections.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (dto.enabled !== undefined) patch.enabled = dto.enabled;
    if (dto.apiKey !== undefined) {
      patch.apiKey =
        dto.apiKey === null || dto.apiKey === '' ? null : dto.apiKey.trim();
    }
    if (dto.pullIntervalMinutes !== undefined) {
      patch.pullIntervalMinutes = Math.max(5, Number(dto.pullIntervalMinutes));
    }
    if (dto.acceptedQueryTypes !== undefined) {
      patch.acceptedQueryTypes = dto.acceptedQueryTypes;
    }
    if (dto.defaultStageId !== undefined) {
      patch.defaultStageId = dto.defaultStageId;
    }
    if (dto.welcomeEnabled !== undefined) {
      patch.welcomeEnabled = dto.welcomeEnabled;
    }
    if (dto.welcomeWhatsappInstanceId !== undefined) {
      patch.welcomeWhatsappInstanceId = dto.welcomeWhatsappInstanceId;
    }
    if (dto.welcomeMessageText !== undefined) {
      patch.welcomeMessageText = dto.welcomeMessageText;
    }
    if (dto.welcomeTemplateName !== undefined) {
      patch.welcomeTemplateName = dto.welcomeTemplateName;
    }
    if (dto.welcomeTemplateLanguage !== undefined) {
      patch.welcomeTemplateLanguage = dto.welcomeTemplateLanguage;
    }
    if (dto.welcomeTemplateBodyVars !== undefined) {
      patch.welcomeTemplateBodyVars = dto.welcomeTemplateBodyVars;
    }

    const [updated] = await this.databaseService.db
      .update(indiamartConnections)
      .set(patch)
      .where(eq(indiamartConnections.organizationId, organizationId))
      .returning();

    return this.sanitize(updated);
  }

  async rotateWebhookToken(organizationId: string) {
    await this.getOrCreate(organizationId);
    const webhookToken = randomBytes(24).toString('hex');
    const [updated] = await this.databaseService.db
      .update(indiamartConnections)
      .set({ webhookToken, updatedAt: new Date() })
      .where(eq(indiamartConnections.organizationId, organizationId))
      .returning();
    return this.sanitize(updated);
  }

  async findByWebhookToken(token: string) {
    const [row] = await this.databaseService.db
      .select()
      .from(indiamartConnections)
      .where(eq(indiamartConnections.webhookToken, token))
      .limit(1);
    return row || null;
  }

  async enqueuePull(organizationId: string, force = false) {
    const conn = await this.getOrCreate(organizationId);
    if (!conn.hasApiKey) {
      throw new BadRequestException('IndiaMART Pull API key is not configured');
    }
    await this.pullQueue.add(
      'pull-org',
      { organizationId, force },
      {
        jobId: force
          ? `indiamart-pull-manual-${organizationId}-${Date.now()}`
          : `indiamart-pull-${organizationId}`,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
    return { queued: true };
  }

  async pullNow(
    organizationId: string,
    options?: { startTime?: string; endTime?: string; force?: boolean },
  ) {
    const [row] = await this.databaseService.db
      .select()
      .from(indiamartConnections)
      .where(eq(indiamartConnections.organizationId, organizationId))
      .limit(1);

    if (!row?.apiKey) {
      throw new BadRequestException('IndiaMART Pull API key is not configured');
    }
    if (!row.enabled) {
      throw new BadRequestException('IndiaMART connection is disabled');
    }
    if (
      (options?.startTime && !options?.endTime) ||
      (!options?.startTime && options?.endTime)
    ) {
      throw new BadRequestException(
        'Both startTime and endTime are required for historical IndiaMART pulls',
      );
    }

    const minGapMs = Math.max(5, row.pullIntervalMinutes || 10) * 60 * 1000;
    if (
      !options?.force &&
      row.lastPullAt &&
      Date.now() - row.lastPullAt.getTime() < minGapMs - 5_000
    ) {
      const waitSec = Math.ceil(
        (minGapMs - (Date.now() - row.lastPullAt.getTime())) / 1000,
      );
      throw new BadRequestException(
        `IndiaMART rate limit: wait ~${waitSec}s before next pull (min ${Math.max(5, row.pullIntervalMinutes || 10)} min)`,
      );
    }

    let leads: Awaited<ReturnType<IndiamartPullClient['fetchLeads']>>;
    try {
      leads = await this.pullClient.fetchLeads(row.apiKey, {
        startTime: options?.startTime,
        endTime: options?.endTime,
      });
    } catch (err: any) {
      const code = err?.indiamartCode;
      // Keep the error on the connection so Settings shows it (an expired key once looked like "0 leads"
      // for weeks), and count it as a pull so the scanner waits the normal interval before retrying.
      const failedAt = new Date();
      await this.databaseService.db
        .update(indiamartConnections)
        .set({
          lastPullAt: failedAt,
          updatedAt: failedAt,
          metadata: {
            ...((row.metadata as Record<string, any>) || {}),
            lastPullSummary: {
              at: failedAt.toISOString(),
              fetched: 0,
              created: 0,
              duplicates: 0,
              ignored: 0,
              items: [],
              error: String(err?.message || err),
            },
          },
        })
        .where(eq(indiamartConnections.organizationId, organizationId));
      if (code === 401 || code === 429) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
    let created = 0;
    let duplicates = 0;
    let ignored = 0;
    const items: Array<{
      uniqueQueryId: string;
      status: string;
      leadId: string | null;
      name: string | null;
      phone: string | null;
      product: string | null;
      queryType: string | null;
      welcomeStatus: string | null;
    }> = [];

    for (const lead of leads) {
      try {
        const result = await this.ingestService.ingestLead(
          organizationId,
          lead,
          'pull',
          { welcomeNewLeadsOnly: Boolean(options?.startTime) },
        );
        if (result.status === 'created') created += 1;
        else if (result.status === 'duplicate') duplicates += 1;
        else ignored += 1;

        items.push({
          uniqueQueryId: String(lead.UNIQUE_QUERY_ID || ''),
          status: result.status,
          leadId: 'leadId' in result ? result.leadId || null : null,
          name: lead.SENDER_NAME ? String(lead.SENDER_NAME) : null,
          phone: lead.SENDER_MOBILE ? String(lead.SENDER_MOBILE) : null,
          product: lead.QUERY_PRODUCT_NAME
            ? String(lead.QUERY_PRODUCT_NAME)
            : null,
          queryType: lead.QUERY_TYPE ? String(lead.QUERY_TYPE) : null,
          welcomeStatus:
            result.status === 'created'
              ? result.welcomeStatus || null
              : null,
        });
      } catch (err: any) {
        this.logger.error(
          `Failed ingesting pulled lead ${lead.UNIQUE_QUERY_ID}: ${err.message}`,
        );
        ignored += 1;
        items.push({
          uniqueQueryId: String(lead.UNIQUE_QUERY_ID || ''),
          status: 'error',
          leadId: null,
          name: lead.SENDER_NAME ? String(lead.SENDER_NAME) : null,
          phone: lead.SENDER_MOBILE ? String(lead.SENDER_MOBILE) : null,
          product: lead.QUERY_PRODUCT_NAME
            ? String(lead.QUERY_PRODUCT_NAME)
            : null,
          queryType: lead.QUERY_TYPE ? String(lead.QUERY_TYPE) : null,
          welcomeStatus: null,
        });
      }
    }

    const pulledAt = new Date();
    const lastPullSummary = {
      at: pulledAt.toISOString(),
      fetched: leads.length,
      created,
      duplicates,
      ignored,
      items,
    };

    await this.databaseService.db
      .update(indiamartConnections)
      .set({
        lastPullAt: pulledAt,
        updatedAt: pulledAt,
        metadata: {
          ...((row.metadata as Record<string, any>) || {}),
          lastPullSummary,
        },
      })
      .where(eq(indiamartConnections.organizationId, organizationId));

    return lastPullSummary;
  }

  async getPullDetails(organizationId: string) {
    const conn = await this.getOrCreate(organizationId);
    const recent = await this.listRecentLeads(organizationId, 50);
    return {
      lastPullAt: conn.lastPullAt,
      lastPullSummary: conn.lastPullSummary,
      recentLeads: recent,
    };
  }

  async listRecentLeads(organizationId: string, limit = 50) {
    const rows = await this.databaseService.db
      .select({
        id: indiamartLeads.id,
        uniqueQueryId: indiamartLeads.uniqueQueryId,
        queryType: indiamartLeads.queryType,
        source: indiamartLeads.source,
        welcomeStatus: indiamartLeads.welcomeStatus,
        leadId: indiamartLeads.leadId,
        createdAt: indiamartLeads.createdAt,
        payload: indiamartLeads.payload,
        leadName: leads.name,
        leadPhone: leads.phone,
      })
      .from(indiamartLeads)
      .leftJoin(leads, eq(indiamartLeads.leadId, leads.id))
      .where(eq(indiamartLeads.organizationId, organizationId))
      .orderBy(desc(indiamartLeads.createdAt))
      .limit(limit);

    return rows.map((r) => {
      const payload = (r.payload || {}) as Record<string, any>;
      return {
        id: r.id,
        uniqueQueryId: r.uniqueQueryId,
        queryType: r.queryType,
        source: r.source,
        welcomeStatus: r.welcomeStatus,
        leadId: r.leadId,
        createdAt: r.createdAt,
        name:
          r.leadName ||
          payload.SENDER_NAME ||
          payload.RESPONSE?.SENDER_NAME ||
          null,
        phone:
          r.leadPhone ||
          payload.SENDER_MOBILE ||
          payload.RESPONSE?.SENDER_MOBILE ||
          null,
        product:
          payload.QUERY_PRODUCT_NAME ||
          payload.RESPONSE?.QUERY_PRODUCT_NAME ||
          null,
        subject: payload.SUBJECT || payload.RESPONSE?.SUBJECT || null,
      };
    });
  }

  async listDueConnections() {
    return this.databaseService.db
      .select()
      .from(indiamartConnections)
      .where(eq(indiamartConnections.enabled, true));
  }
}
