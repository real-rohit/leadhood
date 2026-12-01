import { Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DatabaseService } from '../../../core/database/database.service.js';
import { eq, and } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import * as schema from '../../../core/database/schema/index.js';
import { MessengerGraphService } from './messenger-graph.service.js';
import {
  buildFollowupSettingsSetObj,
  type FollowupInstanceSettingsDto,
} from '../../followups/utils/followup-instance-settings.util.js';
import {
  keepOrReplaceSecret,
  redactChannelSecrets,
} from '../../../shared/utils/channel-secrets.util.js';

@Injectable()
export class MessengerInstancesService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly messengerGraphService: MessengerGraphService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async createOrUpdateInstance(
    organizationId: string,
    name: string,
    appId: string,
    appSecret: string,
    pageId: string,
    pageAccessToken: string,
  ) {
    const existing =
      await this.databaseService.db.query.messengerInstances.findFirst({
        where: and(
          eq(schema.messengerInstances.organizationId, organizationId),
          eq(schema.messengerInstances.pageId, pageId),
        ),
      });

    // Reads only ever send a masked hint, so blank/masked means "keep saved".
    appSecret = keepOrReplaceSecret(appSecret, existing?.appSecret);
    pageAccessToken = keepOrReplaceSecret(
      pageAccessToken,
      existing?.pageAccessToken,
    );

    let result;
    if (existing) {
      result = await this.databaseService.db
        .update(schema.messengerInstances)
        .set({
          name,
          appId,
          appSecret,
          pageAccessToken,
          status: 'CONNECTED',
          updatedAt: new Date(),
        })
        .where(eq(schema.messengerInstances.id, existing.id))
        .returning();
    } else {
      const verifyToken = randomBytes(16).toString('hex');

      result = await this.databaseService.db
        .insert(schema.messengerInstances)
        .values({
          organizationId,
          name,
          appId,
          appSecret,
          pageId,
          pageAccessToken,
          verifyToken,
          status: 'CONNECTED',
          isDefault: false,
        })
        .returning();
    }

    await this.messengerGraphService.subscribePageMessagingFields(
      pageId,
      pageAccessToken,
    );

    return result.map((row) => this.toClient(row));
  }

  async getInstances(organizationId: string) {
    const rows =
      await this.databaseService.db.query.messengerInstances.findMany({
        where: eq(schema.messengerInstances.organizationId, organizationId),
      });
    return rows.map((row) => this.toClient(row));
  }

  async deleteInstance(organizationId: string, id: string) {
    return await this.databaseService.db
      .delete(schema.messengerInstances)
      .where(
        and(
          eq(schema.messengerInstances.id, id),
          eq(schema.messengerInstances.organizationId, organizationId),
        ),
      )
      .returning()
      .then((rows) => rows.map((row) => this.toClient(row)));
  }

  async updateAiMode(organizationId: string, id: string, aiMode: string) {
    const [instance] = await this.databaseService.db
      .update(schema.messengerInstances)
      .set({ aiMode })
      .where(
        and(
          eq(schema.messengerInstances.id, id),
          eq(schema.messengerInstances.organizationId, organizationId),
        ),
      )
      .returning();

    if (!instance) {
      throw new NotFoundException('Messenger instance not found');
    }
    return this.toClient(instance);
  }

  async updateFollowupSettings(
    organizationId: string,
    id: string,
    dto: FollowupInstanceSettingsDto,
  ) {
    const [instance] = await this.databaseService.db
      .update(schema.messengerInstances)
      .set(buildFollowupSettingsSetObj(dto))
      .where(
        and(
          eq(schema.messengerInstances.id, id),
          eq(schema.messengerInstances.organizationId, organizationId),
        ),
      )
      .returning();

    if (!instance) {
      throw new NotFoundException('Messenger instance not found');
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

  async generateVerifyToken(organizationId: string, id: string) {
    const verifyToken = randomBytes(16).toString('hex');
    return await this.databaseService.db
      .update(schema.messengerInstances)
      .set({ verifyToken, updatedAt: new Date() })
      .where(
        and(
          eq(schema.messengerInstances.id, id),
          eq(schema.messengerInstances.organizationId, organizationId),
        ),
      )
      .returning()
      .then((rows) => rows.map((row) => this.toClient(row)));
  }

  private toClient(row: typeof schema.messengerInstances.$inferSelect) {
    return redactChannelSecrets(row);
  }
}
