import { StatusOnlyNumbersService } from './status-only-numbers.service.js';
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Shown when this server has no WhatsApp Web (QR) service configured. */
export const WHATSAPP_WEB_NOT_SET_UP =
  'Unofficial WhatsApp (QR) is not set up on this Leadhood server, so a QR number cannot be added here. Use the Official WhatsApp API (DoubleTick) instead.';
/** Shown when the WhatsApp Web (QR) service did not answer. */
export const WHATSAPP_WEB_UNREACHABLE =
  'Could not reach the WhatsApp Web (QR) service. Try again in a minute, or use the Official WhatsApp API (DoubleTick) instead.';
import { PlanLimitsService } from '../../billing/plan-limits.service.js';
import {
  hideForNewInstancePhone,
  newOrgPhoneKeys,
  restoreOrgPhoneContactsSafe,
} from '../../organizations/org-phone-hide.util.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  whatsappInstances,
  whatsappInstanceAllowedUsers,
} from '../../../core/database/schema/whatsapp.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { leads } from '../../../core/database/schema/leads.js';
import { eq, and, sql, desc, isNull, inArray } from 'drizzle-orm';
import { isAgent } from '../../../core/auth/rbac/scope.util.js';
import { EvolutionProvider } from '../providers/evolution.provider.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { DoubletickApiClient } from '../providers/doubletick-api.client.js';
import {
  MetaCloudApiClient,
  metaGraphErrorMessage,
  type MetaTemplateCreateInput,
} from '../providers/meta-cloud-api.client.js';
import {
  META_CLOUD_PROVIDER,
  isWabaProvider,
} from '../providers/meta-cloud-env.js';
import { WhatsappTemplatesService } from './whatsapp-templates.service.js';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  buildFollowupSettingsSetObj,
  type FollowupInstanceSettingsDto,
} from '../../followups/utils/followup-instance-settings.util.js';
import {
  mapEvolutionStateToStatus,
  type WhatsappInstanceStatus,
} from '../utils/evolution-connection-state.util.js';
import { toEvolutionCustomerPhone } from '../../leads/utils/phone.util.js';
import axios from 'axios';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import { MetaConnectionStore } from '../../meta-connection/meta-connection.store.js';
import {
  allowedWebhookBaseUrls,
  resolveWebhookBaseUrl,
  webhookUrlFor,
} from '../utils/webhook-base-url.util.js';

/** A status-only number never answers, follows up or notifies. */
const STATUS_ONLY_FIELDS = {
  purpose: 'status_only' as const,
  aiMode: 'off',
  followupsEnabled: false,
  isDefault: false,
  isDefaultAgentNotifier: false,
};

@Injectable()
export class WhatsappInstancesService {
  private readonly logger = new Logger(WhatsappInstancesService.name);
  private readonly backendUrl: string;

  constructor(
    private readonly db: DatabaseService,
    private readonly evolutionProvider: EvolutionProvider,
    private readonly evolutionApiClient: EvolutionApiClient,
    private readonly doubletickApiClient: DoubletickApiClient,
    private readonly metaCloudApi: MetaCloudApiClient,
    private readonly configService: ConfigService,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly planLimits?: PlanLimitsService,
    @Optional() private readonly statusOnly?: StatusOnlyNumbersService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly metaTokens?: MetaTokenService,
    @Optional() private readonly metaConnections?: MetaConnectionStore,
    @Optional() private readonly templateStore?: WhatsappTemplatesService,
  ) {
    this.backendUrl =
      this.configService.get<string>('BACKEND_URL') || 'http://localhost:3000';
  }

  /**
   * A WhatsApp number's phone was set or changed: the new phone is the org's own, so its existing
   * chats and leads are hidden (in the background; never fails the save).
   */
  private hideChatsOfNewPhone(
    instance: {
      organizationId: string;
      providerInstanceId?: string | null;
      name?: string | null;
      phoneNumber?: string | null;
    },
    nextPhone: string | null | undefined,
  ) {
    void hideForNewInstancePhone(this.db.db, instance, nextPhone, {
      realtime: this.realtime,
      logger: this.logger,
    });
  }

  async createInstance(
    organizationId: string,
    name: string,
    provider: string = 'evolution',
    apiKey?: string,
    phoneNumber?: string,
    purpose: 'full' | 'status_only' = 'full',
  ) {
    await this.planLimits?.assertCanAddWhatsappNumber(organizationId);
    const statusOnly = purpose === 'status_only' && provider !== 'doubletick';
    const providerInstanceId = `org_${organizationId}_${Date.now()}`;

    if (provider === 'doubletick') {
      const key = String(apiKey ?? '').trim();
      if (!key) {
        throw new BadRequestException('Enter your DoubleTick API key');
      }
      // Check the key with DoubleTick first: a wrong key must not show as Connected.
      const check = await this.doubletickApiClient.verifyApiKey(key);
      if (check === 'invalid') {
        throw new BadRequestException(
          'DoubleTick did not accept this API key. Copy it again from DoubleTick → Settings → API and try again.',
        );
      }
      if (check === 'unreachable') {
        throw new BadRequestException(
          'Could not reach DoubleTick to check the API key. Try again in a minute.',
        );
      }
      apiKey = key;
      const [instance] = await this.db.db
        .insert(whatsappInstances)
        .values({
          organizationId,
          name,
          provider: 'doubletick',
          providerInstanceId,
          status: 'CONNECTED',
          phoneNumber,
          metadata: { apiKey },
        })
        .returning();
      this.hideChatsOfNewPhone(
        { ...instance, phoneNumber: null },
        instance?.phoneNumber,
      );

      let webhookConfigured = false;
      // Register the webhook automatically
      try {
        const webhookUrl = `${this.backendUrl}/api/webhooks/doubletick/${providerInstanceId}`;
        await this.doubletickApiClient.setWebhooks(
          apiKey,
          webhookUrl,
          phoneNumber ? [phoneNumber] : [],
        );
        webhookConfigured = true;
      } catch (error: any) {
        this.logger.warn(
          `Failed to set webhook in DoubleTick API: ${error.message}`,
        );
      }

      return { ...instance, webhookConfigured };
    }

    // Create in Evolution API. A missing or unreachable WhatsApp Web service gets a plain reason
    // (the AI Agent shows it to the owner instead of guessing at phone numbers or regions).
    if (!this.evolutionApiClient.isConfigured()) {
      throw new ServiceUnavailableException(WHATSAPP_WEB_NOT_SET_UP);
    }
    try {
      await this.evolutionProvider.createInstance(providerInstanceId);
    } catch (error: any) {
      if (!error?.response) {
        throw new ServiceUnavailableException(WHATSAPP_WEB_UNREACHABLE);
      }
      throw error;
    }

    // Set Webhooks
    const webhookUrl = `${this.backendUrl}/api/webhooks/evolution`;
    await this.evolutionApiClient.setWebhooks(providerInstanceId, webhookUrl, {
      statusOnly,
    });
    if (statusOnly) {
      await this.evolutionApiClient
        .applyStatusOnlySettings(providerInstanceId)
        .catch((err) =>
          this.logger.warn(
            `Status-only phone settings for ${providerInstanceId}: ${(err as Error).message}`,
          ),
        );
    } else {
      await this.evolutionApiClient
        .applyDefaultSettings(providerInstanceId)
        .catch((err) =>
          this.logger.warn(
            `Default phone settings for ${providerInstanceId}: ${(err as Error).message}`,
          ),
        );
    }

    // Save in DB
    const [instance] = await this.db.db
      .insert(whatsappInstances)
      .values({
        organizationId,
        name,
        provider: 'evolution',
        providerInstanceId,
        status: 'QR_REQUIRED',
        ...(statusOnly ? STATUS_ONLY_FIELDS : {}),
      })
      .returning();
    this.statusOnly?.invalidate();

    return instance;
  }

  /**
   * "Status only" (the CRM only posts WhatsApp Status, never reads, stores or answers this
   * number's chats) or back to a full CRM number. Evolution's webhook and phone settings follow.
   */
  async setPurpose(
    organizationId: string,
    id: string,
    purpose: 'full' | 'status_only',
  ) {
    if (purpose !== 'full' && purpose !== 'status_only') {
      throw new BadRequestException("purpose must be 'full' or 'status_only'");
    }
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!instance) throw new NotFoundException('WhatsApp number not found');
    if (purpose === 'status_only' && instance.provider !== 'evolution') {
      throw new BadRequestException(
        'Only WhatsApp Web (QR) numbers can be status-only',
      );
    }
    const [row] = await this.db.db
      .update(whatsappInstances)
      .set({
        purpose,
        // Off for a status-only number; switching back leaves AI and follow-ups off until turned on.
        ...(purpose === 'status_only' ? STATUS_ONLY_FIELDS : {}),
        updatedAt: new Date(),
      })
      .where(eq(whatsappInstances.id, id))
      .returning();
    this.statusOnly?.invalidate();
    const webhookUrl = `${this.backendUrl}/api/webhooks/evolution`;
    let webhookUpdated = true;
    try {
      await this.evolutionApiClient.setWebhooks(
        instance.providerInstanceId,
        webhookUrl,
        {
          statusOnly: purpose === 'status_only',
        },
      );
      if (purpose === 'status_only') {
        await this.evolutionApiClient.applyStatusOnlySettings(
          instance.providerInstanceId,
        );
      } else {
        await this.evolutionApiClient.applyDefaultSettings(
          instance.providerInstanceId,
        );
      }
    } catch (err) {
      webhookUpdated = false;
      this.logger.warn(
        `Purpose ${purpose} for ${instance.providerInstanceId}: ${(err as Error).message}`,
      );
    }
    return { ...row, webhookUpdated };
  }

  async getInstances(
    organizationId: string,
    opts?: { userId?: string; role?: string },
  ) {
    const instances = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId));

    // Inbox polls this list often. Don't wait on Evolution for every GET —
    // refresh stale statuses after we return DB rows.
    for (const instance of instances) {
      if (
        instance.providerInstanceId?.startsWith('playground_instance_') ||
        instance.name === 'Playground Dummy Instance' ||
        isWabaProvider(instance.provider) ||
        instance.status === 'CONNECTED'
      ) {
        continue;
      }
      void this.syncEvolutionStatusIfStale(instance).catch((err: any) =>
        this.logger.warn(
          `background Evolution status sync failed for ${instance.providerInstanceId}: ${err?.message || err}`,
        ),
      );
    }

    const live = instances.filter(
      (i) =>
        !String(i.providerInstanceId || '').startsWith(
          'playground_instance_',
        ) && i.name !== 'Playground Dummy Instance',
    );

    // Sales agents: owned numbers + manager-assigned Send-via allowlist.
    if (opts?.userId && isAgent(opts.role)) {
      const allowed = await this.db.db
        .select({
          instanceId: whatsappInstanceAllowedUsers.whatsappInstanceId,
        })
        .from(whatsappInstanceAllowedUsers)
        .where(
          and(
            eq(whatsappInstanceAllowedUsers.organizationId, organizationId),
            eq(whatsappInstanceAllowedUsers.userId, opts.userId),
          ),
        );
      const allowedIds = new Set(allowed.map((r) => r.instanceId));
      return live
        .filter((i) => i.ownedByUserId === opts.userId || allowedIds.has(i.id))
        .map(redactMetaCloudToken);
    }
    return live.map(redactMetaCloudToken);
  }

  /** Agent may send via owned or allowlisted instances only. */
  async assertAgentCanSendVia(
    organizationId: string,
    userId: string,
    role: string | undefined,
    providerInstanceId: string,
  ) {
    if (!isAgent(role)) return;
    if (providerInstanceId.startsWith('playground_instance_')) return;

    const [row] = await this.db.db
      .select({
        id: whatsappInstances.id,
        ownedByUserId: whatsappInstances.ownedByUserId,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.providerInstanceId, providerInstanceId),
        ),
      )
      .limit(1);

    if (!row) {
      throw new BadRequestException(
        'Selected send channel was not found. Choose another WhatsApp instance.',
      );
    }
    if (row.ownedByUserId === userId) return;

    const [allowed] = await this.db.db
      .select({ id: whatsappInstanceAllowedUsers.id })
      .from(whatsappInstanceAllowedUsers)
      .where(
        and(
          eq(whatsappInstanceAllowedUsers.organizationId, organizationId),
          eq(whatsappInstanceAllowedUsers.userId, userId),
          eq(whatsappInstanceAllowedUsers.whatsappInstanceId, row.id),
        ),
      )
      .limit(1);

    if (!allowed) {
      throw new ForbiddenException(
        'You are not allowed to send from this WhatsApp number',
      );
    }
  }

  /** Checks whether an agent is allowed to send via a specific WhatsApp instance without throwing. */
  async canAgentSendVia(
    organizationId: string,
    userId: string,
    providerInstanceId: string,
  ): Promise<boolean> {
    try {
      await this.assertAgentCanSendVia(
        organizationId,
        userId,
        'agent',
        providerInstanceId,
      );
      return true;
    } catch {
      return false;
    }
  }

  /** Resolve the agent's default WhatsApp instance (owned or allowlisted). */
  async getAgentDefaultSendInstance(
    organizationId: string,
    userId: string,
  ): Promise<string | null> {
    // 1. Check for owned instance (prefer CONNECTED)
    const ownedList = await this.db.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.ownedByUserId, userId),
        ),
      );

    const connectedOwned = ownedList.find((i) => i.status === 'CONNECTED');
    if (connectedOwned?.providerInstanceId) {
      return connectedOwned.providerInstanceId;
    }
    if (ownedList.length > 0 && ownedList[0]?.providerInstanceId) {
      return ownedList[0].providerInstanceId;
    }

    // 2. Check for allowlisted instance
    const allowed = await this.db.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
      })
      .from(whatsappInstanceAllowedUsers)
      .innerJoin(
        whatsappInstances,
        eq(
          whatsappInstances.id,
          whatsappInstanceAllowedUsers.whatsappInstanceId,
        ),
      )
      .where(
        and(
          eq(whatsappInstanceAllowedUsers.organizationId, organizationId),
          eq(whatsappInstanceAllowedUsers.userId, userId),
        ),
      );

    const connectedAllowed = allowed.find((i) => i.status === 'CONNECTED');
    if (connectedAllowed?.providerInstanceId) {
      return connectedAllowed.providerInstanceId;
    }
    return allowed[0]?.providerInstanceId || null;
  }

  private async resolvePhoneNumberFromEvolution(
    providerInstanceId: string,
    currentPhoneNumber: string | null,
  ): Promise<string | null> {
    if (currentPhoneNumber) return currentPhoneNumber;

    const apiInstances = await this.evolutionApiClient.fetchInstances();
    const apiInstance = apiInstances.find(
      (ai: any) =>
        ai.name === providerInstanceId ||
        ai.instance?.instanceName === providerInstanceId,
    );
    if (!apiInstance) return currentPhoneNumber;

    const rawNum =
      apiInstance.number ||
      apiInstance.ownerJid?.split('@')[0] ||
      apiInstance.instance?.owner ||
      apiInstance.instance?.ownerJid?.split('@')[0];
    return rawNum || currentPhoneNumber;
  }

  private async syncEvolutionStatusIfStale<
    T extends typeof whatsappInstances.$inferSelect,
  >(instance: T): Promise<T> {
    if (isWabaProvider(instance.provider) || instance.status === 'CONNECTED') {
      return instance;
    }

    try {
      const state = await this.evolutionProvider.getConnectionState(
        instance.providerInstanceId,
      );
      const mappedState = mapEvolutionStateToStatus(state);
      let phoneNumber = instance.phoneNumber;

      if (mappedState === 'CONNECTED') {
        phoneNumber = await this.resolvePhoneNumberFromEvolution(
          instance.providerInstanceId,
          phoneNumber,
        );
      }

      if (
        mappedState !== instance.status ||
        phoneNumber !== instance.phoneNumber
      ) {
        const [updated] = await this.db.db
          .update(whatsappInstances)
          .set({ status: mappedState, phoneNumber })
          .where(eq(whatsappInstances.id, instance.id))
          .returning();
        this.hideChatsOfNewPhone(instance, phoneNumber);
        return (updated ?? instance) as T;
      }
    } catch (error: any) {
      this.logger.warn(
        `Failed to sync Evolution status for ${instance.providerInstanceId}: ${error.message}`,
      );
    }

    return instance;
  }

  async getInstanceDependencies(organizationId: string, id: string) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    // 1. Count messages
    const [msgCount] = await this.db.db
      .select({ count: sql<number>`count(*)` })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          sql`${messages.metadata}->>'providerInstanceId' = ${instance.providerInstanceId}`,
        ),
      );

    // 2. Count leads connected to these messages/conversations
    const [leadCount] = await this.db.db
      .select({ count: sql<number>`count(distinct ${leads.id})` })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          sql`${leads.conversationId} IN (
            SELECT DISTINCT conversation_id 
            FROM messages 
            WHERE organization_id = ${organizationId} 
            AND metadata->>'providerInstanceId' = ${instance.providerInstanceId}
          )`,
        ),
      );

    return {
      messagesCount: Number(msgCount?.count || 0),
      leadsCount: Number(leadCount?.count || 0),
    };
  }

  async deleteInstance(
    organizationId: string,
    id: string,
    migrateToId?: string,
  ) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    // Check dependency counts first
    const dependencies = await this.getInstanceDependencies(organizationId, id);

    if (dependencies.messagesCount > 0 || dependencies.leadsCount > 0) {
      if (!migrateToId) {
        throw new BadRequestException(
          `Cannot delete instance. It has ${dependencies.leadsCount} leads and ${dependencies.messagesCount} messages connected. Please migrate them first.`,
        );
      }

      // Fetch the target instance to verify it exists and belongs to the same org
      const [targetInstance] = await this.db.db
        .select()
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.id, migrateToId),
            eq(whatsappInstances.organizationId, organizationId),
          ),
        );

      if (!targetInstance) {
        throw new NotFoundException('Target instance for migration not found');
      }

      this.logger.log(
        `Migrating ${dependencies.messagesCount} messages from instance ${instance.providerInstanceId} to ${targetInstance.providerInstanceId} before deletion...`,
      );

      // Run migration inside transaction
      await this.db.db.transaction(async (tx) => {
        await tx.execute(sql`
          UPDATE messages
          SET metadata = jsonb_set(metadata, '{providerInstanceId}', to_jsonb(${targetInstance.providerInstanceId}::text))
          WHERE organization_id = ${organizationId}
          AND metadata->>'providerInstanceId' = ${sql`${instance.providerInstanceId}`}
        `);
      });
    }

    if (instance.provider === META_CLOUD_PROVIDER) {
      // Stop Meta sending this number's webhooks to us; the token goes with the row.
      const meta = instance.metadata || {};
      if (meta.accessToken && meta.wabaId) {
        try {
          await this.metaCloudApi.unsubscribeApp(meta.accessToken, meta.wabaId);
        } catch (error) {
          this.logger.warn(
            `Failed to unsubscribe Leadhood from WABA ${meta.wabaId}: ${metaGraphErrorMessage(error)}`,
          );
        }
      }
    } else if (!isWabaProvider(instance.provider)) {
      try {
        await this.evolutionProvider.deleteInstance(
          instance.providerInstanceId,
        );
      } catch (error) {
        this.logger.warn(
          `Failed to delete instance in Evolution API: ${error}`,
        );
      }
    }

    await this.db.db
      .delete(whatsappInstances)
      .where(eq(whatsappInstances.id, id));

    return { success: true };
  }

  async updateAiMode(organizationId: string, id: string, aiMode: string) {
    const [instance] = await this.db.db
      .update(whatsappInstances)
      .set({ aiMode, updatedAt: new Date() })
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .returning();

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    return instance;
  }

  /**
   * Per-number override of the org's `teamLateTakeoverOnPassive` (team-late backup reply on an
   * Extract Only number). Stored in metadata so no migration is needed; null removes the override.
   */
  async setTeamLateBackup(
    organizationId: string,
    id: string,
    enabled: boolean | null,
  ) {
    const patch =
      enabled === null
        ? sql`coalesce(${whatsappInstances.metadata}, '{}'::jsonb) - 'teamLateTakeoverOnPassive'`
        : sql`coalesce(${whatsappInstances.metadata}, '{}'::jsonb) || jsonb_build_object('teamLateTakeoverOnPassive', ${enabled}::boolean)`;
    const [instance] = await this.db.db
      .update(whatsappInstances)
      .set({ metadata: patch, updatedAt: new Date() })
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .returning({
        id: whatsappInstances.id,
        metadata: whatsappInstances.metadata,
      });
    if (!instance) throw new NotFoundException('Instance not found');
    return instance;
  }

  async updateFollowupSettings(
    organizationId: string,
    id: string,
    dto: FollowupInstanceSettingsDto,
  ) {
    const setObj = buildFollowupSettingsSetObj(dto);

    const [instance] = await this.db.db
      .update(whatsappInstances)
      .set(setObj)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .returning();

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    if (dto.followupsEnabled === true) {
      this.eventEmitter.emit('whatsapp.followups.enabled', {
        organizationId,
        providerInstanceId: instance.providerInstanceId,
        minGapSeconds: instance.followupMinGapSeconds,
      });
    }

    this.eventEmitter.emit('whatsapp.followups.limits.changed', {
      organizationId,
      providerInstanceId: instance.providerInstanceId,
      followupsEnabled: instance.followupsEnabled !== false,
    });

    return instance;
  }

  async updateDefaultNotifier(
    organizationId: string,
    id: string,
    isDefaultAgentNotifier: boolean,
  ) {
    await this.db.db.transaction(async (tx) => {
      // If setting to true, unset all others
      if (isDefaultAgentNotifier) {
        await tx
          .update(whatsappInstances)
          .set({ isDefaultAgentNotifier: false })
          .where(eq(whatsappInstances.organizationId, organizationId));
      }

      await tx
        .update(whatsappInstances)
        .set({ isDefaultAgentNotifier })
        .where(
          and(
            eq(whatsappInstances.id, id),
            eq(whatsappInstances.organizationId, organizationId),
          ),
        );
    });

    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(eq(whatsappInstances.id, id));

    return instance;
  }

  /**
   * Number roles (plan 9.3), one place for: sales (talks to leads), operations notifications
   * (= the default agent notifier, one per org) and OTP sender (sends security codes such as
   * the Super Admin gate OTP, one per org). One number may hold every role. Only the roles
   * given change.
   */
  async setNumberRoles(
    organizationId: string,
    id: string,
    roles: { sales?: boolean; operations?: boolean; otpSender?: boolean },
  ) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!instance) throw new NotFoundException('WhatsApp number not found');
    const turningOn =
      roles.sales === true ||
      roles.operations === true ||
      roles.otpSender === true;
    if (turningOn && instance.purpose === 'status_only') {
      throw new BadRequestException(
        'A status-only number cannot hold sales, operations or OTP roles',
      );
    }
    if (typeof roles.operations === 'boolean') {
      await this.updateDefaultNotifier(organizationId, id, roles.operations);
    }
    if (
      typeof roles.otpSender === 'boolean' ||
      typeof roles.sales === 'boolean'
    ) {
      await this.db.db.transaction(async (tx) => {
        if (roles.otpSender === true) {
          await tx
            .update(whatsappInstances)
            .set({ isOtpSender: false })
            .where(eq(whatsappInstances.organizationId, organizationId));
        }
        await tx
          .update(whatsappInstances)
          .set({
            ...(typeof roles.otpSender === 'boolean'
              ? { isOtpSender: roles.otpSender }
              : {}),
            ...(typeof roles.sales === 'boolean'
              ? { isSalesNumber: roles.sales }
              : {}),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(whatsappInstances.id, id),
              eq(whatsappInstances.organizationId, organizationId),
            ),
          );
      });
    }
    return this.getNumberRoles(organizationId);
  }

  /** Every number with its roles, and which number holds operations / OTP sender. */
  async getNumberRoles(organizationId: string) {
    const rows = await this.db.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        phoneNumber: whatsappInstances.phoneNumber,
        provider: whatsappInstances.provider,
        status: whatsappInstances.status,
        purpose: whatsappInstances.purpose,
        isSalesNumber: whatsappInstances.isSalesNumber,
        isDefaultAgentNotifier: whatsappInstances.isDefaultAgentNotifier,
        isOtpSender: whatsappInstances.isOtpSender,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId))
      .orderBy(whatsappInstances.createdAt);
    const numbers = rows.map((r) => ({
      id: r.id,
      name: r.name,
      phoneNumber: r.phoneNumber,
      provider: r.provider,
      status: r.status,
      purpose: r.purpose,
      roles: {
        sales: r.purpose !== 'status_only' && r.isSalesNumber,
        operations: r.isDefaultAgentNotifier,
        otpSender: r.isOtpSender,
      },
    }));
    const pick = (fn: (n: (typeof numbers)[number]) => boolean) => {
      const n = numbers.find(fn);
      return n
        ? { id: n.id, name: n.name, status: n.status, provider: n.provider }
        : null;
    };
    return {
      numbers,
      operations: pick((n) => n.roles.operations),
      otpSender: pick((n) => n.roles.otpSender),
      salesCount: numbers.filter((n) => n.roles.sales).length,
    };
  }

  async getQrCode(organizationId: string, id: string, number?: string) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    const pairingNumber = number
      ? toEvolutionCustomerPhone(number) ||
        number.replace(/\D/g, '') ||
        undefined
      : undefined;

    let qrData: { qrcode: string | null; pairingCode: string | null } | null =
      null;
    if (!isWabaProvider(instance.provider)) {
      try {
        // Pairing codes only work on a fresh Baileys session. If we already
        // started QR connect (state=connecting), Evolution returns pairingCode=null.
        if (pairingNumber) {
          qrData = await this.requestPairingCode(
            instance.providerInstanceId,
            pairingNumber,
          );
        } else {
          qrData = await this.evolutionProvider.getQrCode(
            instance.providerInstanceId,
          );
        }
      } catch (error: any) {
        this.logger.warn(
          `Failed to fetch QR code from Evolution API for instance ${instance.providerInstanceId}: ${error.message}`,
        );
      }

      // If QR code is null, check connection state. If not found / error / disconnected, recreate the instance in Evolution API with the same name.
      if (!qrData) {
        try {
          const state = await this.evolutionProvider.getConnectionState(
            instance.providerInstanceId,
          );
          if (
            state === 'ERROR' ||
            state === 'close' ||
            state === 'DISCONNECTED'
          ) {
            this.logger.log(
              `Re-registering instance ${instance.providerInstanceId} in Evolution API...`,
            );
            await this.evolutionProvider.createInstance(
              instance.providerInstanceId,
            );
            const webhookUrl = `${this.backendUrl}/api/webhooks/evolution`;
            await this.evolutionApiClient.setWebhooks(
              instance.providerInstanceId,
              webhookUrl,
            );

            if (pairingNumber) {
              qrData = await this.requestPairingCode(
                instance.providerInstanceId,
                pairingNumber,
              );
            } else {
              qrData = await this.evolutionProvider.getQrCode(
                instance.providerInstanceId,
              );
            }
          }
        } catch (err: any) {
          this.logger.error(
            `Error auto-recreating evolution instance: ${err.message}`,
          );
        }
      }
    }

    let mappedState: WhatsappInstanceStatus =
      instance.status as WhatsappInstanceStatus;
    let phoneNumber = instance.phoneNumber;

    if (!isWabaProvider(instance.provider)) {
      const state = await this.evolutionProvider.getConnectionState(
        instance.providerInstanceId,
      );
      mappedState = mapEvolutionStateToStatus(state);

      if (mappedState === 'CONNECTED') {
        phoneNumber = await this.resolvePhoneNumberFromEvolution(
          instance.providerInstanceId,
          phoneNumber,
        );
      }
    }

    const updatePayload: {
      status: WhatsappInstanceStatus;
      phoneNumber?: string | null;
      qrCode?: string;
    } = { status: mappedState, phoneNumber };

    if (pairingNumber && mappedState !== 'CONNECTED') {
      updatePayload.phoneNumber = pairingNumber;
    }

    if (qrData?.qrcode && mappedState !== 'CONNECTED') {
      updatePayload.qrCode = qrData.qrcode;
    }

    if (
      mappedState !== instance.status ||
      updatePayload.phoneNumber !== instance.phoneNumber ||
      (qrData?.qrcode && mappedState !== 'CONNECTED')
    ) {
      await this.db.db
        .update(whatsappInstances)
        .set(updatePayload)
        .where(eq(whatsappInstances.id, id));
      this.hideChatsOfNewPhone(instance, updatePayload.phoneNumber);
    }

    if (mappedState === 'CONNECTED') {
      return { qrcode: null, pairingCode: null, status: mappedState };
    }

    return {
      qrcode: qrData?.qrcode ?? null,
      pairingCode: qrData?.pairingCode ?? null,
      status: mappedState,
    };
  }

  /**
   * Evolution only returns pairingCode when /connect?number= runs on a `close`
   * session. A prior QR fetch leaves state=connecting and pairingCode=null.
   */
  private async requestPairingCode(
    providerInstanceId: string,
    pairingNumber: string,
  ): Promise<{ qrcode: string | null; pairingCode: string | null } | null> {
    await this.ensureClosedSessionForPairing(providerInstanceId);

    let last: { qrcode: string | null; pairingCode: string | null } | null =
      null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      last = await this.evolutionProvider.getQrCode(
        providerInstanceId,
        pairingNumber,
      );
      if (last?.pairingCode) {
        return last;
      }
      this.logger.warn(
        `Pairing code attempt ${attempt}/3 for ${providerInstanceId} returned null`,
      );
      if (attempt < 3) {
        await this.ensureClosedSessionForPairing(providerInstanceId, true);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    return last;
  }

  private async waitForEvolutionState(
    providerInstanceId: string,
    wanted: string[],
    timeoutMs = 6000,
  ): Promise<string> {
    const started = Date.now();
    let state =
      await this.evolutionProvider.getConnectionState(providerInstanceId);
    while (!wanted.includes(state) && Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, 400));
      state =
        await this.evolutionProvider.getConnectionState(providerInstanceId);
    }
    return state;
  }

  private async ensureClosedSessionForPairing(
    providerInstanceId: string,
    forceRecreate = false,
  ): Promise<void> {
    const state =
      await this.evolutionProvider.getConnectionState(providerInstanceId);

    if (state === 'open') {
      return;
    }

    if (state === 'connecting' || state === 'CONNECTING' || forceRecreate) {
      this.logger.log(
        `Resetting ${providerInstanceId} before pairing (was ${state})`,
      );
      await this.evolutionProvider.logoutInstance(providerInstanceId);
      const afterLogout = await this.waitForEvolutionState(providerInstanceId, [
        'close',
        'DISCONNECTED',
        'ERROR',
      ]);
      if (
        afterLogout === 'close' ||
        afterLogout === 'DISCONNECTED' ||
        afterLogout === 'ERROR'
      ) {
        return;
      }

      this.logger.warn(
        `Logout left ${providerInstanceId} in ${afterLogout} — recreating instance`,
      );
      try {
        await this.evolutionProvider.deleteInstance(providerInstanceId);
      } catch (err: any) {
        this.logger.warn(
          `Delete before pairing recreate failed: ${err?.message || err}`,
        );
      }
      await this.evolutionProvider.createInstance(providerInstanceId);
      const webhookUrl = `${this.backendUrl}/api/webhooks/evolution`;
      await this.evolutionApiClient.setWebhooks(providerInstanceId, webhookUrl);
    }
  }

  /**
   * Lightweight status check — does not call Evolution /connect,
   * so pairing codes / QR are not refreshed prematurely.
   */
  async getConnectionStatus(organizationId: string, id: string) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    if (isWabaProvider(instance.provider)) {
      return { status: instance.status };
    }
    // Deaf-number watchdog: "open" is not enough when WhatsApp acks none of the sends.
    const ack = {
      ackHealth: instance.ackHealth ?? null,
      deafSince: instance.deafSince ?? null,
      lastAutoRestartAt: instance.lastAutoRestartAt ?? null,
      ackCheckedAt: instance.ackCheckedAt ?? null,
    };

    const state = await this.evolutionProvider.getConnectionState(
      instance.providerInstanceId,
    );
    const mappedState = mapEvolutionStateToStatus(state);
    let phoneNumber = instance.phoneNumber;

    if (mappedState === 'CONNECTED') {
      phoneNumber = await this.resolvePhoneNumberFromEvolution(
        instance.providerInstanceId,
        phoneNumber,
      );
    }

    if (
      mappedState !== instance.status ||
      phoneNumber !== instance.phoneNumber
    ) {
      await this.db.db
        .update(whatsappInstances)
        .set({ status: mappedState, phoneNumber })
        .where(eq(whatsappInstances.id, id));
      this.hideChatsOfNewPhone(instance, phoneNumber);
    }

    return { status: mappedState, ...ack };
  }

  /**
   * Re-link a number WhatsApp stopped answering (deaf-number watchdog: "needs re-link"). Logs the
   * session out on Evolution so the next QR request shows a fresh code; the phone then scans it.
   */
  async startRelink(organizationId: string, id: string) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );
    if (!instance) throw new NotFoundException('Instance not found');
    if (isWabaProvider(instance.provider)) {
      throw new BadRequestException(
        'Only WhatsApp Web numbers can be linked again with a QR code',
      );
    }
    try {
      await this.evolutionProvider.logoutInstance(instance.providerInstanceId);
    } catch (err: any) {
      // Already logged out is fine: the QR step works either way.
      this.logger.warn(
        `Logout before re-link of ${instance.providerInstanceId} failed: ${err?.message || err}`,
      );
    }
    await this.db.db
      .update(whatsappInstances)
      .set({
        status: 'DISCONNECTED',
        ackHealth: null,
        deafSince: null,
        updatedAt: new Date(),
      })
      .where(eq(whatsappInstances.id, id));
    return { ok: true, status: 'DISCONNECTED' };
  }

  async updateInstance(
    organizationId: string,
    id: string,
    updateDto: { name?: string; apiKey?: string; phoneNumber?: string },
  ) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    const setObj: any = {};
    if (updateDto.name !== undefined) setObj.name = updateDto.name;
    if (updateDto.phoneNumber !== undefined)
      setObj.phoneNumber = updateDto.phoneNumber;
    if (updateDto.apiKey !== undefined) {
      setObj.metadata = {
        ...((instance.metadata as any) || {}),
        apiKey: updateDto.apiKey,
      };
    }

    const [updated] = await this.db.db
      .update(whatsappInstances)
      .set(setObj)
      .where(eq(whatsappInstances.id, id))
      .returning();
    if (updateDto.phoneNumber !== undefined) {
      this.hideChatsOfNewPhone(instance, updateDto.phoneNumber);
      // A corrected phone: what the old one hid comes back (unless another org number has it).
      const oldKeys = newOrgPhoneKeys(
        [updateDto.phoneNumber],
        [instance.phoneNumber],
      );
      if (oldKeys.length) {
        void restoreOrgPhoneContactsSafe(this.db.db, organizationId, oldKeys, {
          realtime: this.realtime,
          logger: this.logger,
          source: 'WhatsApp number',
        });
      }
    }

    if (instance.provider === 'doubletick' && updateDto.apiKey) {
      try {
        const webhookUrl = `${this.backendUrl}/api/webhooks/doubletick/${instance.providerInstanceId}`;
        const key = updateDto.apiKey || (instance.metadata as any)?.apiKey;
        const num = updateDto.phoneNumber || instance.phoneNumber;
        await this.doubletickApiClient.setWebhooks(
          key,
          webhookUrl,
          num ? [num] : [],
        );
      } catch (error: any) {
        this.logger.warn(
          `Failed to update webhook in DoubleTick API: ${error.message}`,
        );
      }
    }

    return updated;
  }

  /**
   * Point one number's webhook at a chosen API base (BACKEND_URL or one in WEBHOOK_BASE_URLS),
   * so numbers can move to a new domain one by one. Checks `<base>/api/health` first (DNS + SSL).
   * Evolution replaces the old URL. DoubleTick adds a second webhook next to the old one — both
   * deliver until the old one is deleted in DoubleTick → Settings → Webhooks (messages are
   * de-duplicated by id). Meta Cloud uses the app-level callback URL set in the Meta dashboard.
   * dryRun only reports the current and target URLs.
   */
  async reregisterWebhook(
    organizationId: string,
    id: string,
    opts: { baseUrl?: string; dryRun?: boolean } = {},
  ) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );
    if (!instance) throw new NotFoundException('Instance not found');
    if (instance.providerInstanceId.startsWith('playground_instance')) {
      throw new BadRequestException('Playground numbers have no webhook');
    }
    if (instance.provider === META_CLOUD_PROVIDER) {
      throw new BadRequestException(
        'Meta Cloud numbers use the callback URL set in the Meta app dashboard (WhatsApp → Configuration)',
      );
    }

    const allowed = allowedWebhookBaseUrls(
      this.backendUrl,
      this.configService.get<string>('WEBHOOK_BASE_URLS'),
    );
    const base = resolveWebhookBaseUrl(opts.baseUrl, allowed);
    if (!base) {
      throw new BadRequestException(
        `Base URL not allowed. Allowed: ${allowed.join(', ')} (add more in WEBHOOK_BASE_URLS)`,
      );
    }
    const targetUrl = webhookUrlFor(
      instance.provider,
      base,
      instance.providerInstanceId,
    );
    const meta = (instance.metadata as Record<string, any>) || {};
    const current =
      instance.provider === 'evolution'
        ? ((
            await this.evolutionApiClient.findWebhook(
              instance.providerInstanceId,
            )
          )?.url ?? null)
        : (meta.webhookUrl ?? null);
    const summary = {
      instanceId: instance.id,
      name: instance.name,
      provider: instance.provider,
      currentUrl: current,
      targetUrl,
      allowedBaseUrls: allowed,
    };

    const health = await this.checkWebhookBaseHealth(base);
    if (opts.dryRun) return { ...summary, dryRun: true, health };
    if (!health.ok) {
      throw new BadRequestException(
        `${base}/api/health is not reachable (${health.error}) — fix DNS / SSL first`,
      );
    }

    if (instance.provider === 'doubletick') {
      if (!meta.apiKey) {
        throw new BadRequestException(
          'This DoubleTick number has no API key saved',
        );
      }
      await this.doubletickApiClient.setWebhooks(
        meta.apiKey,
        targetUrl,
        instance.phoneNumber ? [instance.phoneNumber] : [],
      );
    } else {
      await this.evolutionApiClient.setWebhooks(
        instance.providerInstanceId,
        targetUrl,
      );
    }

    await this.db.db
      .update(whatsappInstances)
      .set({
        metadata: {
          ...meta,
          webhookUrl: targetUrl,
          webhookRegisteredAt: new Date().toISOString(),
        },
        updatedAt: new Date(),
      })
      .where(eq(whatsappInstances.id, instance.id));

    return {
      ...summary,
      registered: true,
      note:
        instance.provider === 'doubletick'
          ? 'DoubleTick now has both webhooks. Once messages arrive on the new one, delete the old one in DoubleTick → Settings → Webhooks.'
          : 'Evolution replaced the old webhook.',
    };
  }

  /** GET <base>/api/health with normal TLS checks; a bad cert or missing DNS fails here. */
  protected async checkWebhookBaseHealth(
    base: string,
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await axios.get(`${base}/api/health`, {
        timeout: 10_000,
        validateStatus: () => true,
      });
      return res.status >= 200 && res.status < 300
        ? { ok: true }
        : { ok: false, error: `HTTP ${res.status}` };
    } catch (error: any) {
      return {
        ok: false,
        error: error?.code || error?.message || 'unreachable',
      };
    }
  }

  async updateOwner(
    organizationId: string,
    id: string,
    ownedByUserId: string | null,
  ) {
    const [instance] = await this.db.db
      .update(whatsappInstances)
      .set({ ownedByUserId, updatedAt: new Date() })
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .returning();

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    return instance;
  }

  async getTemplatesForInstance(organizationId: string, id: string) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );

    if (!instance) {
      throw new NotFoundException('Instance not found');
    }

    if (instance.provider === META_CLOUD_PROVIDER) {
      // Same shape as DoubleTick's list: approved templates only (pickers). The sync also saves
      // each template's variables / header / buttons, which the Cloud API send needs.
      if (this.templateStore) {
        const synced = await this.templateStore.sync(organizationId, id);
        return {
          templates: synced.templates
            .filter((t) => t.status === 'APPROVED')
            .map((t) => ({
              name: t.name,
              language: t.language,
              category: t.category,
              status: t.status,
              bodyText: t.bodyText,
              headerType: t.headerFormat,
              headerText: t.headerText,
              headerMediaUrl: t.headerMediaUrl,
              footerText: t.footerText,
              buttons: (t.buttons || []).map((b) => ({
                type: b.type,
                text: b.text,
              })),
            })),
        };
      }
      const all = await this.listMetaTemplates(organizationId, id);
      return {
        templates: all.templates.filter((t) => t.status === 'APPROVED'),
      };
    }

    if (instance.provider !== 'doubletick') {
      throw new BadRequestException('Instance provider is not DoubleTick');
    }

    const apiKey = (instance.metadata as any)?.apiKey;
    if (!apiKey) {
      throw new BadRequestException(
        'DoubleTick API key is not configured for this instance',
      );
    }

    return this.doubletickApiClient.getTemplates(apiKey);
  }

  // ── WhatsApp Cloud API (Leadhood Meta app) ─────────────────────────────

  /**
   * Embedded Signup finished in the browser: exchange the code for the
   * client's business token, point the WABA's webhooks at us, register the
   * number for Cloud API and save it as a `meta_cloud` instance.
   */
  async connectMetaCloudEmbedded(
    organizationId: string,
    input: {
      code: string;
      /** Missing when Meta's popup did not send its session info: read from the token then. */
      wabaId?: string;
      phoneNumberId?: string;
      businessId?: string;
      name?: string;
    },
  ) {
    let accessToken: string;
    try {
      accessToken = await this.metaCloudApi.exchangeCode(input.code);
    } catch (error) {
      throw new BadRequestException(
        `Meta login could not be completed: ${metaGraphErrorMessage(error)}`,
      );
    }
    let wabaId = String(input.wabaId || '').trim();
    let phoneNumberId = String(input.phoneNumberId || '').trim();
    if (!wabaId || !phoneNumberId) {
      const picked = await this.pickSignupNumber(accessToken);
      wabaId = picked.wabaId;
      phoneNumberId = picked.phoneNumberId;
    }
    return this.saveMetaCloudInstance(organizationId, {
      wabaId,
      phoneNumberId,
      accessToken,
      businessId: input.businessId,
      name: input.name,
      connectedVia: 'embedded_signup',
      register: true,
    });
  }

  /**
   * The one number an Embedded Signup login shared, found from the token. Numbers that are
   * already connected are skipped, so adding a second number to the same account still works.
   */
  private async pickSignupNumber(
    accessToken: string,
  ): Promise<{ wabaId: string; phoneNumberId: string }> {
    let numbers: Awaited<ReturnType<MetaCloudApiClient['listSignupNumbers']>>;
    try {
      numbers = await this.metaCloudApi.listSignupNumbers(accessToken);
    } catch (error) {
      this.logger.warn(
        `Embedded Signup: could not read numbers from the token: ${metaGraphErrorMessage(error)}`,
      );
      throw new BadRequestException(
        'Meta did not share a WhatsApp number in this login. Finish every step in the Facebook window, then try Connect again.',
      );
    }
    if (numbers.length === 0) {
      throw new BadRequestException(
        'Meta did not share a WhatsApp number in this login. Finish every step in the Facebook window, then try Connect again.',
      );
    }
    const connected = await this.db.db
      .select({ providerInstanceId: whatsappInstances.providerInstanceId })
      .from(whatsappInstances)
      .where(
        inArray(
          whatsappInstances.providerInstanceId,
          numbers.map((n) => n.phoneNumberId),
        ),
      );
    const taken = new Set(connected.map((c) => c.providerInstanceId));
    const fresh = numbers.filter((n) => !taken.has(n.phoneNumberId));
    const candidates = fresh.length > 0 ? fresh : numbers;
    if (candidates.length > 1) {
      throw new BadRequestException(
        'This Meta login shared more than one WhatsApp number. Try Connect again and choose one number in the Facebook window.',
      );
    }
    return candidates[0];
  }

  /**
   * "Connect Meta" wizard: a number of a WhatsApp account the owner already has, saved with the
   * business sign-in token. Not registered again (it may already be live on Cloud API) unless the
   * same popup just created it through Embedded Signup.
   */
  async connectMetaCloudWithToken(
    organizationId: string,
    input: {
      wabaId: string;
      phoneNumberId: string;
      accessToken: string;
      businessId?: string;
      name?: string;
      register?: boolean;
    },
  ) {
    return this.saveMetaCloudInstance(organizationId, {
      wabaId: input.wabaId,
      phoneNumberId: input.phoneNumberId,
      accessToken: input.accessToken,
      businessId: input.businessId,
      name: input.name,
      connectedVia: 'embedded_signup',
      register: input.register === true,
    });
  }

  /** Dev / test number: WABA id, phone number id and a token pasted by an admin. */
  async connectMetaCloudManual(
    organizationId: string,
    input: {
      wabaId: string;
      phoneNumberId: string;
      accessToken: string;
      name?: string;
    },
  ) {
    return this.saveMetaCloudInstance(organizationId, {
      ...input,
      connectedVia: 'manual',
      register: false,
    });
  }

  private async saveMetaCloudInstance(
    organizationId: string,
    input: {
      wabaId: string;
      phoneNumberId: string;
      accessToken: string;
      businessId?: string;
      name?: string;
      connectedVia: 'embedded_signup' | 'manual';
      register: boolean;
    },
  ) {
    const wabaId = String(input.wabaId || '').trim();
    const phoneNumberId = String(input.phoneNumberId || '').trim();
    if (!/^\d+$/.test(wabaId) || !/^\d+$/.test(phoneNumberId)) {
      throw new BadRequestException(
        'WhatsApp account id and phone number id must be numeric',
      );
    }

    const [existing] = await this.db.db
      .select({
        id: whatsappInstances.id,
        organizationId: whatsappInstances.organizationId,
        phoneNumber: whatsappInstances.phoneNumber,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.providerInstanceId, phoneNumberId));
    if (existing && existing.organizationId !== organizationId) {
      throw new BadRequestException(
        'This WhatsApp number is already connected to another Leadhood workspace',
      );
    }

    let phone: Awaited<ReturnType<MetaCloudApiClient['getPhoneNumber']>>;
    try {
      phone = await this.metaCloudApi.getPhoneNumber(
        input.accessToken,
        phoneNumberId,
      );
      await this.metaCloudApi.subscribeApp(input.accessToken, wabaId);
    } catch (error) {
      throw new BadRequestException(
        `Could not reach this WhatsApp number on Meta: ${metaGraphErrorMessage(error)}`,
      );
    }

    if (input.register) {
      // Fresh numbers must be registered once for Cloud API; already-registered
      // numbers return an error we can ignore.
      try {
        await this.metaCloudApi.registerNumber(
          input.accessToken,
          phoneNumberId,
          String(Math.floor(100000 + Math.random() * 900000)),
        );
      } catch (error) {
        this.logger.warn(
          `Meta register for ${phoneNumberId} skipped: ${metaGraphErrorMessage(error)}`,
        );
      }
    }

    const displayPhone = phone.display_phone_number?.replace(/\D/g, '') || null;
    const values = {
      name:
        input.name?.trim() ||
        phone.verified_name ||
        phone.display_phone_number ||
        'WhatsApp Cloud API',
      phoneNumber: displayPhone,
      status: 'CONNECTED' as const,
      lastConnectedAt: new Date(),
      metadata: {
        wabaId,
        accessToken: input.accessToken,
        // Client's business portfolio id (Embedded Signup v4 session info).
        businessId: /^\d+$/.test(String(input.businessId || ''))
          ? String(input.businessId)
          : null,
        connectedVia: input.connectedVia,
        verifiedName: phone.verified_name || null,
        qualityRating: phone.quality_rating || null,
      },
    };
    // A reconnect keeps what the CRM added to metadata (webhook notes, health mirror).
    const mergedValues = {
      ...values,
      metadata: sql`coalesce(${whatsappInstances.metadata}, '{}'::jsonb) || ${JSON.stringify(values.metadata)}::jsonb`,
    };

    if (!existing)
      await this.planLimits?.assertCanAddWhatsappNumber(organizationId);
    const [instance] = existing
      ? await this.db.db
          .update(whatsappInstances)
          .set(mergedValues)
          .where(eq(whatsappInstances.id, existing.id))
          .returning()
      : await this.db.db
          .insert(whatsappInstances)
          .values({
            organizationId,
            provider: META_CLOUD_PROVIDER,
            providerInstanceId: phoneNumberId,
            ...values,
          })
          .returning();
    this.hideChatsOfNewPhone(
      { ...instance, phoneNumber: existing ? existing.phoneNumber : null },
      instance?.phoneNumber,
    );
    // Embedded Signup numbers also show under the org's one Meta connection (Connect Meta card).
    if (input.connectedVia === 'embedded_signup') {
      await this.metaConnections
        ?.addAssets(organizationId, {
          wabas: [
            {
              id: wabaId,
              phoneNumbers: [{ id: phoneNumberId, name: values.name }],
            },
          ],
        })
        .catch((error) =>
          this.logger.warn(
            `Could not note WhatsApp account ${wabaId} on the Meta connection: ${(error as Error).message}`,
          ),
        );
    }

    this.syncTemplatesAfterConnect(organizationId, instance?.id);
    return redactMetaCloudToken(instance);
  }

  /**
   * A Cloud API number just connected: pull its templates from Meta in the background, so the
   * approved ones are ready in the chat template picker without a manual "Sync".
   */
  private syncTemplatesAfterConnect(
    organizationId: string,
    instanceId: string | undefined,
  ) {
    if (!instanceId || !this.templateStore) return;
    void this.templateStore
      .sync(organizationId, instanceId)
      .then((r) =>
        this.logger.log(
          `Synced ${r.synced} templates for new Cloud API number ${instanceId}`,
        ),
      )
      .catch((error) =>
        this.logger.warn(
          `Template sync after connect failed for ${instanceId}: ${(error as Error)?.message || error}`,
        ),
      );
  }

  private async getMetaCloudInstance(organizationId: string, id: string) {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, id),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );
    if (!instance) throw new NotFoundException('Instance not found');
    if (instance.provider !== META_CLOUD_PROVIDER) {
      throw new BadRequestException(
        'This number is not connected through WhatsApp Cloud API',
      );
    }
    const meta = instance.metadata || {};
    if (!meta.accessToken || !meta.wabaId) {
      throw new BadRequestException(
        'WhatsApp Cloud API number is missing its connection — reconnect it',
      );
    }
    // "Connect Meta" token first (fresh after a reconnect); the number's saved token as fallback.
    const accessToken =
      (await this.metaTokens
        ?.tokenOr(
          organizationId,
          { waba: String(meta.wabaId) },
          String(meta.accessToken),
        )
        .catch(() => null)) || String(meta.accessToken);
    return { instance, accessToken, wabaId: String(meta.wabaId) };
  }

  /** Every template on the number's WhatsApp account, with Meta's review status. */
  async listMetaTemplates(organizationId: string, id: string) {
    const { accessToken, wabaId } = await this.getMetaCloudInstance(
      organizationId,
      id,
    );
    let rows: any[];
    try {
      rows = await this.metaCloudApi.listTemplates(accessToken, wabaId);
    } catch (error) {
      throw new BadRequestException(
        `Could not load templates from Meta: ${metaGraphErrorMessage(error)}`,
      );
    }
    return {
      templates: rows.map((t) => {
        const components = Array.isArray(t.components) ? t.components : [];
        const find = (type: string) =>
          components.find((c: any) => String(c?.type).toUpperCase() === type);
        return {
          id: String(t.id),
          name: String(t.name),
          language: t.language,
          category: t.category,
          status: t.status,
          rejectedReason:
            t.rejected_reason && t.rejected_reason !== 'NONE'
              ? t.rejected_reason
              : null,
          bodyText: find('BODY')?.text || null,
          headerText:
            find('HEADER')?.format === 'TEXT'
              ? find('HEADER')?.text || null
              : null,
          footerText: find('FOOTER')?.text || null,
          buttons: (find('BUTTONS')?.buttons || []).map((b: any) => ({
            type: b.type,
            text: b.text,
          })),
        };
      }),
    };
  }

  /** Submit a new template to Meta for review (status starts PENDING). */
  async createMetaTemplate(
    organizationId: string,
    id: string,
    input: {
      name: string;
      language: string;
      category: MetaTemplateCreateInput['category'];
      bodyText: string;
      bodyExamples?: string[];
      headerText?: string;
      footerText?: string;
      quickReplies?: string[];
    },
  ) {
    const { accessToken, wabaId } = await this.getMetaCloudInstance(
      organizationId,
      id,
    );
    const name = String(input.name || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!name) throw new BadRequestException('Template name is required');
    const bodyText = String(input.bodyText || '').trim();
    if (!bodyText) throw new BadRequestException('Template body is required');

    const varCount = new Set(bodyText.match(/\{\{\d+\}\}/g) || []).size;
    const examples = (input.bodyExamples || []).map((v) => String(v).trim());
    if (varCount > 0 && examples.filter(Boolean).length < varCount) {
      throw new BadRequestException(
        `Give an example value for each of the ${varCount} variable(s) in the body`,
      );
    }

    const components: MetaTemplateCreateInput['components'] = [];
    if (input.headerText?.trim()) {
      components.push({
        type: 'HEADER',
        format: 'TEXT',
        text: input.headerText.trim(),
      });
    }
    components.push({
      type: 'BODY',
      text: bodyText,
      ...(varCount > 0
        ? { example: { body_text: [examples.slice(0, varCount)] } }
        : {}),
    });
    if (input.footerText?.trim()) {
      components.push({ type: 'FOOTER', text: input.footerText.trim() });
    }
    const quickReplies = (input.quickReplies || [])
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10);
    if (quickReplies.length) {
      components.push({
        type: 'BUTTONS',
        buttons: quickReplies.map((text) => ({
          type: 'QUICK_REPLY' as const,
          text,
        })),
      });
    }

    try {
      return await this.metaCloudApi.createTemplate(accessToken, wabaId, {
        name,
        language: input.language || 'en',
        category: input.category,
        components,
      });
    } catch (error) {
      throw new BadRequestException(
        `Meta rejected the template: ${metaGraphErrorMessage(error)}`,
      );
    }
  }

  async deleteMetaTemplate(organizationId: string, id: string, name: string) {
    const { accessToken, wabaId } = await this.getMetaCloudInstance(
      organizationId,
      id,
    );
    try {
      return await this.metaCloudApi.deleteTemplate(accessToken, wabaId, name);
    } catch (error) {
      throw new BadRequestException(
        `Could not delete the template: ${metaGraphErrorMessage(error)}`,
      );
    }
  }

  /** Mark the WhatsApp chat read on Evolution so the phone unread badge clears. */
  async markProviderChatRead(params: {
    organizationId: string;
    conversationId: string;
    customerPhone?: string | null;
    providerInstanceId?: string | null;
  }): Promise<void> {
    const instanceId = (params.providerInstanceId || '').trim();
    const phone = (params.customerPhone || '').trim();
    if (
      !instanceId ||
      instanceId.startsWith('playground_instance_') ||
      !phone
    ) {
      return;
    }
    const [instance] = await this.db.db
      .select({
        provider: whatsappInstances.provider,
        providerInstanceId: whatsappInstances.providerInstanceId,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, params.organizationId),
          eq(whatsappInstances.providerInstanceId, instanceId),
        ),
      )
      .limit(1);
    if (!instance || isWabaProvider(instance.provider)) return;

    const inboundIds = await this.db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, params.conversationId),
          eq(messages.senderType, 'customer'),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(12);

    const ids: string[] = [];
    for (const row of inboundIds) {
      const meta = (row.metadata || {}) as Record<string, unknown>;
      const id =
        (typeof meta.providerMessageId === 'string' &&
          meta.providerMessageId) ||
        (typeof meta.messageId === 'string' && meta.messageId) ||
        '';
      if (id && id !== 'all') ids.push(id);
    }

    await this.evolutionApiClient.markChatAsRead(
      instance.providerInstanceId,
      phone,
      ids,
    );
  }
}

/** Never send a Cloud API business token to the browser. */
function redactMetaCloudToken<
  T extends { provider?: string | null; metadata?: unknown },
>(instance: T): T {
  if (instance?.provider !== META_CLOUD_PROVIDER || !instance.metadata)
    return instance;
  const { accessToken: _token, ...rest } = instance.metadata as Record<
    string,
    unknown
  >;
  return { ...instance, metadata: { ...rest, connected: !!_token } };
}
