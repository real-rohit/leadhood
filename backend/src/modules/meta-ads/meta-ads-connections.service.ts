import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import { messengerInstances } from '../../core/database/schema/messenger.js';
import { MetaAdsGraphClient } from './meta-ads-graph.client.js';
import { MetaAdsSyncService } from './meta-ads-sync.service.js';
import { normalizeAdAccountId } from './meta-ads.types.js';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';

export interface UpdateMetaAdsConnectionDto {
  enabled?: boolean;
  adAccountId?: string | null;
  accessToken?: string | null;
  pageId?: string | null;
  syncIntervalMinutes?: number;
}

@Injectable()
export class MetaAdsConnectionsService {
  private readonly logger = new Logger(MetaAdsConnectionsService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly graph: MetaAdsGraphClient,
    private readonly syncService: MetaAdsSyncService,
    @InjectQueue('meta-ads-sync') private readonly syncQueue: Queue,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  /** "Connect Meta" token first, the token pasted in Meta Ads settings as fallback. */
  private async adsToken(organizationId: string, saved: string | null) {
    return this.tokens ? this.tokens.tokenOr(organizationId, 'ads', saved) : saved;
  }

  /** Never returns the token itself: the browser and MCP only learn whether one is saved. */
  private async sanitize(row: typeof metaAdsConnections.$inferSelect) {
    const viaMetaLogin = Boolean(
      this.tokens && (await this.tokens.tokenOr(row.organizationId, 'ads', null)),
    );
    const metadata = (row.metadata || {}) as Record<string, any>;
    return {
      id: row.id,
      organizationId: row.organizationId,
      enabled: row.enabled,
      adAccountId: row.adAccountId || null,
      pageId: row.pageId || null,
      hasAccessToken: Boolean(row.accessToken) || viaMetaLogin,
      // 'meta_login' = the org's Connect Meta sign-in supplies the token (nothing to paste).
      tokenSource: viaMetaLogin ? 'meta_login' : row.accessToken ? 'manual' : null,
      syncIntervalMinutes: row.syncIntervalMinutes,
      lastSyncAt: row.lastSyncAt,
      lastSyncSummary: metadata.lastSyncSummary || null,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async getOrCreate(organizationId: string) {
    const [existing] = await this.databaseService.db
      .select()
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);

    if (existing) return this.sanitize(existing);

    let defaultPageId: string | null = null;
    const [messenger] = await this.databaseService.db
      .select({ pageId: messengerInstances.pageId })
      .from(messengerInstances)
      .where(eq(messengerInstances.organizationId, organizationId))
      .limit(1);
    defaultPageId = messenger?.pageId || null;

    const [created] = await this.databaseService.db
      .insert(metaAdsConnections)
      .values({
        organizationId,
        enabled: false,
        pageId: defaultPageId,
        status: 'disconnected',
      })
      .returning();

    return this.sanitize(created);
  }

  async update(organizationId: string, dto: UpdateMetaAdsConnectionDto) {
    await this.getOrCreate(organizationId);

    if (dto.syncIntervalMinutes != null) {
      const mins = Number(dto.syncIntervalMinutes);
      if (!Number.isFinite(mins) || mins < 15) {
        throw new BadRequestException(
          'syncIntervalMinutes must be at least 15',
        );
      }
    }

    const setObj: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.enabled !== undefined) setObj.enabled = dto.enabled;
    if (dto.adAccountId !== undefined) {
      setObj.adAccountId = dto.adAccountId
        ? normalizeAdAccountId(dto.adAccountId)
        : null;
    }
    if (dto.accessToken !== undefined) {
      setObj.accessToken =
        dto.accessToken && dto.accessToken.trim()
          ? dto.accessToken.trim()
          : null;
    }
    if (dto.pageId !== undefined) {
      setObj.pageId = dto.pageId?.trim() || null;
    }
    if (dto.syncIntervalMinutes !== undefined) {
      setObj.syncIntervalMinutes = Number(dto.syncIntervalMinutes);
    }

    const [updated] = await this.databaseService.db
      .update(metaAdsConnections)
      .set(setObj)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .returning();

    return this.sanitize(updated);
  }

  async testConnection(organizationId: string) {
    const [conn] = await this.databaseService.db
      .select()
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);

    const token = conn ? await this.adsToken(organizationId, conn.accessToken) : null;
    if (!conn || !token || !conn.adAccountId) {
      throw new BadRequestException(
        'Save Ad Account ID and access token before testing',
      );
    }

    try {
      const result = await this.graph.testConnection(
        token,
        conn.adAccountId,
      );
      await this.databaseService.db
        .update(metaAdsConnections)
        .set({
          status: 'connected',
          metadata: {
            ...(conn.metadata || {}),
            lastTest: { at: new Date().toISOString(), ...result },
          },
          updatedAt: new Date(),
        })
        .where(eq(metaAdsConnections.organizationId, organizationId));
      return result;
    } catch (err: any) {
      await this.databaseService.db
        .update(metaAdsConnections)
        .set({
          status: 'error',
          metadata: {
            ...(conn.metadata || {}),
            lastTest: {
              at: new Date().toISOString(),
              ok: false,
              error: err.message,
            },
          },
          updatedAt: new Date(),
        })
        .where(eq(metaAdsConnections.organizationId, organizationId));
      throw new BadRequestException(err.message || 'Meta connection test failed');
    }
  }

  async syncNow(organizationId: string) {
    const [conn] = await this.databaseService.db
      .select()
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);

    if (
      !conn?.adAccountId ||
      !(await this.adsToken(organizationId, conn.accessToken))
    ) {
      throw new BadRequestException(
        'Save Ad Account ID and access token before syncing',
      );
    }

    try {
      return await this.syncService.syncOrganization(organizationId);
    } catch (err: any) {
      this.logger.error(`Meta Ads sync failed: ${err?.message || err}`);
      throw new BadRequestException(
        err?.message || 'Meta Ads sync failed',
      );
    }
  }

  async enqueueSync(organizationId: string) {
    await this.syncQueue.add(
      'sync-org',
      { organizationId },
      {
        jobId: `meta-ads-sync-${organizationId}-${Date.now()}`,
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    );
    return { queued: true };
  }

  /** Enabled connections, each with the token the sync will really use. */
  async listDueConnections() {
    const rows = await this.databaseService.db
      .select()
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.enabled, true));
    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        accessToken: await this.adsToken(row.organizationId, row.accessToken),
      })),
    );
  }
}
