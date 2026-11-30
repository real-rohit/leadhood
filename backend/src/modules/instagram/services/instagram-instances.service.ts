import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DatabaseService } from '../../../core/database/database.service.js';
import { eq, and } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import * as schema from '../../../core/database/schema/index.js';
import { InstagramGraphService } from './instagram-graph.service.js';
import {
  buildFollowupSettingsSetObj,
  type FollowupInstanceSettingsDto,
} from '../../followups/utils/followup-instance-settings.util.js';
import {
  buildTokenHealth,
  defaultLongLivedExpiry,
  graphApiErrorMessage,
  isInstagramLoginToken,
  mergeTokenMetadata,
} from '../utils/instagram-token.util.js';
import {
  keepOrReplaceSecret,
  redactChannelSecrets,
} from '../../../shared/utils/channel-secrets.util.js';
import {
  orderInstagramInstances,
  pickInstagramInstance,
} from '../utils/instagram-instance-pick.util.js';

@Injectable()
export class InstagramInstancesService {
  private readonly logger = new Logger(InstagramInstancesService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly instagramGraphService: InstagramGraphService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async createOrUpdateInstance(
    organizationId: string,
    name: string,
    appId: string,
    appSecret: string,
    pageId: string,
    instagramAccountId: string,
    pageAccessToken: string,
    /**
     * additional = true (Meta login): an account the org does not have yet is added next to
     * the others. Without it (the old manual form) the org's one account is replaced, as before.
     */
    opts: {
      additional?: boolean;
      /** The account the settings form is editing (an org can have several). */
      instanceId?: string | null;
    } = {},
  ) {
    const rows = await this.databaseService.db.query.instagramInstances.findMany({
      where: eq(schema.instagramInstances.organizationId, organizationId),
      orderBy: (t, { asc }) => [asc(t.createdAt)],
    });
    const sameAccount = instagramAccountId
      ? rows.find((r) => r.instagramAccountId === instagramAccountId)
      : undefined;
    // Same Instagram account → that row. Else the row the form is editing. Only the old manual
    // form with nothing picked still replaces the org's default (first) account.
    const picked = opts.instanceId
      ? pickInstagramInstance(rows, { instanceId: opts.instanceId })
      : null;
    if (opts.instanceId && !sameAccount && !picked) {
      throw new NotFoundException('That Instagram account is not connected in this workspace');
    }
    const existing =
      sameAccount ?? picked ?? (opts.additional ? undefined : (pickInstagramInstance(rows) ?? undefined));

    const now = new Date();
    // Reads only ever send a masked hint, so blank/masked means "keep saved".
    appSecret = keepOrReplaceSecret(appSecret, existing?.appSecret);
    const token = keepOrReplaceSecret(pageAccessToken, existing?.pageAccessToken);
    const issuedAt = now.toISOString();
    // Facebook Page tokens (combined Meta login) never expire; Instagram-login tokens last 60 days.
    const expiresAt = isInstagramLoginToken(token)
      ? defaultLongLivedExpiry(now).toISOString()
      : null;

    let result;
    if (existing) {
      result = await this.databaseService.db
        .update(schema.instagramInstances)
        .set({
          name,
          appId,
          appSecret,
          pageId,
          instagramAccountId,
          pageAccessToken: token,
          status: 'CONNECTED',
          updatedAt: now,
          metadata: mergeTokenMetadata(existing.metadata, {
            tokenIssuedAt: issuedAt,
            tokenExpiresAt: expiresAt,
            tokenRefreshedAt: null,
            tokenRefreshError: null,
          }),
        })
        .where(eq(schema.instagramInstances.id, existing.id))
        .returning();
    } else {
      const verifyToken = randomBytes(16).toString('hex');

      result = await this.databaseService.db
        .insert(schema.instagramInstances)
        .values({
          organizationId,
          name,
          appId,
          appSecret,
          pageId,
          instagramAccountId,
          pageAccessToken: token,
          verifyToken,
          status: 'CONNECTED',
          // The first account stays the default one (inbox, reports); later ones are extra.
          isDefault: rows.length === 0,
          metadata: mergeTokenMetadata({}, {
            tokenIssuedAt: issuedAt,
            tokenExpiresAt: expiresAt,
            tokenRefreshError: null,
          }),
        })
        .returning();
    }

    const saved = result[0];
    if (saved && token) {
      const validated = await this.validateAndStampToken(saved.id, token, now);
      result = [validated];
    }

    await this.instagramGraphService.subscribePageMessagingFields(
      pageId,
      token,
    );

    return result.map((row) => this.toClient(row));
  }

  async getInstance(organizationId: string) {
    const rows =
      await this.databaseService.db.query.instagramInstances.findMany({
        where: eq(schema.instagramInstances.organizationId, organizationId),
      });
    // Default account first, then the oldest: a screen that shows one account shows the same one.
    return orderInstagramInstances(rows).map((row) => this.toClient(row));
  }

  async deleteInstance(organizationId: string, id: string) {
    return await this.databaseService.db
      .delete(schema.instagramInstances)
      .where(
        and(
          eq(schema.instagramInstances.id, id),
          eq(schema.instagramInstances.organizationId, organizationId),
        ),
      )
      .returning()
      .then((rows) => rows.map((row) => this.toClient(row)));
  }

  async updateFollowupSettings(
    organizationId: string,
    id: string,
    dto: FollowupInstanceSettingsDto,
  ) {
    const [instance] = await this.databaseService.db
      .update(schema.instagramInstances)
      .set(buildFollowupSettingsSetObj(dto))
      .where(
        and(
          eq(schema.instagramInstances.id, id),
          eq(schema.instagramInstances.organizationId, organizationId),
        ),
      )
      .returning();

    if (!instance) {
      throw new NotFoundException('Instagram instance not found');
    }

    if (dto.followupsEnabled === true) {
      this.eventEmitter.emit('whatsapp.followups.enabled', {
        organizationId,
        providerInstanceId: instance.id,
        minGapSeconds: instance.followupMinGapSeconds,
      });
    }
    this.eventEmitter.emit('whatsapp.followups.limits.changed', {
      organizationId,
      providerInstanceId: instance.id,
      followupsEnabled: instance.followupsEnabled !== false,
    });
    return this.toClient(instance);
  }

  async updateAiMode(organizationId: string, id: string, aiMode: string) {
    const [instance] = await this.databaseService.db
      .update(schema.instagramInstances)
      .set({ aiMode })
      .where(
        and(
          eq(schema.instagramInstances.id, id),
          eq(schema.instagramInstances.organizationId, organizationId),
        ),
      )
      .returning();

    if (!instance) {
      throw new NotFoundException('Instagram instance not found');
    }
    return this.toClient(instance);
  }

  async generateVerifyToken(organizationId: string, id: string) {
    const verifyToken = randomBytes(16).toString('hex');
    const rows = await this.databaseService.db
      .update(schema.instagramInstances)
      .set({ verifyToken, updatedAt: new Date() })
      .where(
        and(
          eq(schema.instagramInstances.id, id),
          eq(schema.instagramInstances.organizationId, organizationId),
        ),
      )
      .returning();
    return rows.map((row) => this.toClient(row));
  }

  private async validateAndStampToken(
    instanceId: string,
    accessToken: string,
    now: Date,
  ) {
    const current =
      await this.databaseService.db.query.instagramInstances.findFirst({
        where: eq(schema.instagramInstances.id, instanceId),
      });
    if (!current) {
      throw new NotFoundException('Instagram instance not found');
    }

    try {
      const me = await this.instagramGraphService.validateUserToken(
        accessToken,
        current.instagramAccountId,
      );
      const [updated] = await this.databaseService.db
        .update(schema.instagramInstances)
        .set({
          status: 'CONNECTED',
          lastConnectedAt: now,
          metadata: mergeTokenMetadata(current.metadata, {
            igUserId: me.id || undefined,
            igUsername: me.username || undefined,
            tokenRefreshError: null,
          }),
          updatedAt: now,
        })
        .where(eq(schema.instagramInstances.id, instanceId))
        .returning();
      return updated || current;
    } catch (err: unknown) {
      const message = graphApiErrorMessage(err);
      this.logger.warn(
        `Instagram token validation failed for ${instanceId}: ${message}`,
      );
      const [updated] = await this.databaseService.db
        .update(schema.instagramInstances)
        .set({
          status: 'ERROR',
          metadata: mergeTokenMetadata(current.metadata, {
            tokenRefreshError: message,
          }),
          updatedAt: now,
        })
        .where(eq(schema.instagramInstances.id, instanceId))
        .returning();
      return updated || current;
    }
  }

  private toClient(row: typeof schema.instagramInstances.$inferSelect) {
    return {
      ...redactChannelSecrets(row),
      tokenHealth: buildTokenHealth({
        status: row.status,
        metadata: row.metadata,
      }),
    };
  }
}
