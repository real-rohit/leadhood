import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizationMemberships } from '../../../core/database/schema/index.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import {
  MetaCloudApiClient,
  metaGraphErrorMessage,
} from '../providers/meta-cloud-api.client.js';
import {
  META_CLOUD_PROVIDER,
  metaAppId,
  metaAppSecret,
  metaWebhookVerifyToken,
} from '../providers/meta-cloud-env.js';
import {
  applyMetaHealthEvent,
  healthFromGraph,
  healthProblems,
  messagingLimitLabel,
  META_WHATSAPP_WEBHOOK_FIELDS,
  type MetaCloudNumberHealth,
} from '../utils/meta-cloud-health.util.js';
import {
  WhatsappTemplatesService,
  type TemplateStatusChange,
} from './whatsapp-templates.service.js';

type InstanceRow = typeof whatsappInstances.$inferSelect;

/** A saved check older than this is refreshed when the settings card asks for it. */
const HEALTH_STALE_MS = 6 * 60 * 60 * 1000;

const TEMPLATE_FIELDS = new Set([
  'message_template_status_update',
  'message_template_quality_update',
  'template_category_update',
]);

/**
 * Health of WhatsApp Cloud API numbers: quality rating, messaging limit, display-name status and
 * account state. Read from Meta on demand (settings card, MCP) and kept current by the
 * `phone_number_quality_update`, `phone_number_name_update`, `account_update`,
 * `account_review_update` and `account_alerts` webhooks. Owners and admins get a notification when
 * something gets worse.
 */
@Injectable()
export class MetaCloudHealthService {
  private readonly logger = new Logger(MetaCloudHealthService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly api: MetaCloudApiClient,
    private readonly templates: WhatsappTemplatesService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly metaTokens?: MetaTokenService,
  ) {}

  private async instanceOf(organizationId: string, instanceId: string): Promise<InstanceRow> {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, instanceId),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!instance) throw new NotFoundException('WhatsApp number not found');
    if (instance.provider !== META_CLOUD_PROVIDER) {
      throw new BadRequestException('Number health is only available for WhatsApp Cloud API numbers');
    }
    return instance;
  }

  private async tokenFor(instance: InstanceRow): Promise<{ accessToken: string; wabaId: string }> {
    const meta = (instance.metadata || {}) as Record<string, any>;
    const wabaId = String(meta.wabaId || '').trim();
    const saved = meta.accessToken ? String(meta.accessToken) : null;
    const accessToken =
      (wabaId
        ? (await this.metaTokens?.get(instance.organizationId, { waba: wabaId }).catch(() => null))?.token
        : null) || saved;
    if (!wabaId || !accessToken) {
      throw new BadRequestException('This WhatsApp Cloud API number is missing its connection. Reconnect it.');
    }
    return { accessToken, wabaId };
  }

  private webhookCheckedAt = 0;
  private webhookMissing: string[] = [];

  /**
   * Once a day at most: make sure the Leadhood Meta app receives template / quality / account
   * webhooks (adds the missing fields). Never fails the health check.
   */
  private async ensureWebhookFields(): Promise<string[]> {
    if (Date.now() - this.webhookCheckedAt < 24 * 60 * 60 * 1000) return this.webhookMissing;
    this.webhookCheckedAt = Date.now();
    try {
      const result = await this.webhookFields(true);
      this.webhookMissing = result.missing;
      if (result.fixed) this.logger.log('Added the missing WhatsApp webhook fields on the Meta app');
    } catch (error: any) {
      this.logger.warn(`WhatsApp webhook field check failed: ${error?.message || error}`);
      this.webhookMissing = [...META_WHATSAPP_WEBHOOK_FIELDS].filter((f) => f !== 'messages');
    }
    return this.webhookMissing;
  }

  private view(instance: InstanceRow, health: MetaCloudNumberHealth | null, checkedAt: Date | null) {
    return {
      instanceId: instance.id,
      name: instance.name,
      phoneNumber: instance.phoneNumber,
      health,
      messagingLimit: messagingLimitLabel(health?.messagingLimitTier),
      problems: health ? healthProblems(health) : [],
      checkedAt,
      /** Webhook fields Meta does not send us yet: live updates are missing, press Refresh instead. */
      webhookFieldsMissing: this.webhookMissing,
    };
  }

  /** Saved health; reads Meta first when there is none yet or it is older than six hours. */
  async get(organizationId: string, instanceId: string) {
    const instance = await this.instanceOf(organizationId, instanceId);
    const stale =
      !instance.health ||
      !instance.healthCheckedAt ||
      Date.now() - instance.healthCheckedAt.getTime() > HEALTH_STALE_MS;
    if (stale) {
      try {
        return await this.refreshInstance(instance);
      } catch (error: any) {
        this.logger.warn(`Health refresh for ${instance.id} failed: ${error?.message || error}`);
      }
    }
    return this.view(instance, (instance.health as MetaCloudNumberHealth) || null, instance.healthCheckedAt);
  }

  /** Read the number and its WhatsApp account from Meta now and save the result. */
  async refresh(organizationId: string, instanceId: string) {
    return this.refreshInstance(await this.instanceOf(organizationId, instanceId));
  }

  private async refreshInstance(instance: InstanceRow) {
    const { accessToken, wabaId } = await this.tokenFor(instance);
    let phone: Record<string, any>;
    try {
      phone = await this.api.getPhoneNumberHealth(accessToken, instance.providerInstanceId);
    } catch (error) {
      throw new BadRequestException(`Could not read this number from Meta: ${metaGraphErrorMessage(error)}`);
    }
    // The account read is extra: a missing permission on it must not hide the number's own health.
    const waba = await this.api.getWabaHealth(accessToken, wabaId).catch((error) => {
      this.logger.warn(`WhatsApp account ${wabaId} health read failed: ${metaGraphErrorMessage(error)}`);
      return null;
    });
    const previous = (instance.health as MetaCloudNumberHealth) || null;
    const health = healthFromGraph(phone, waba, previous);
    const checkedAt = new Date();
    await this.save(instance.id, health, checkedAt);
    await this.notifyIfWorse(instance, previous, health);
    await this.ensureWebhookFields();
    return this.view(instance, health, checkedAt);
  }

  private async save(instanceId: string, health: MetaCloudNumberHealth, checkedAt?: Date) {
    await this.db.db
      .update(whatsappInstances)
      .set({
        health,
        ...(checkedAt ? { healthCheckedAt: checkedAt } : {}),
        // The list screens read these two from metadata already.
        metadata: sql`coalesce(${whatsappInstances.metadata}, '{}'::jsonb) || ${JSON.stringify({
          qualityRating: health.qualityRating,
          verifiedName: health.verifiedName,
        })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(whatsappInstances.id, instanceId));
  }

  /** Health of every Cloud API number of the org (saved values, no Meta call). */
  async list(organizationId: string) {
    const rows = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.provider, META_CLOUD_PROVIDER),
        ),
      );
    return {
      numbers: rows.map((r) =>
        this.view(r, (r.health as MetaCloudNumberHealth) || null, r.healthCheckedAt),
      ),
    };
  }

  /**
   * One non-message change from the WhatsApp webhook (`entry.id` = WhatsApp account id).
   * Template fields go to the template store; number / account fields update saved health.
   */
  async applyWebhook(wabaId: string, field: string, value: any): Promise<void> {
    if (TEMPLATE_FIELDS.has(field)) {
      const changes = await this.templates.applyMetaWebhook(wabaId, field, value);
      await this.notifyTemplateChanges(changes);
      return;
    }
    const rows = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.provider, META_CLOUD_PROVIDER),
          sql`${whatsappInstances.metadata}->>'wabaId' = ${String(wabaId)}`,
        ),
      );
    if (!rows.length) return;
    // Number events name one number; account events touch every number of the account.
    const display = String(value?.display_phone_number || value?.phone_number || '').replace(/\D/g, '');
    const perNumber = field === 'phone_number_quality_update' || field === 'phone_number_name_update';
    const targets =
      perNumber && display
        ? rows.filter((r) => String(r.phoneNumber || '').replace(/\D/g, '') === display)
        : rows;
    for (const instance of targets) {
      const previous = (instance.health as MetaCloudNumberHealth) || null;
      const next = applyMetaHealthEvent(previous, field, value);
      if (!next) continue;
      await this.save(instance.id, next);
      await this.notifyIfWorse(instance, previous, next);
    }
  }

  private async admins(organizationId: string): Promise<string[]> {
    const rows = await this.db.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      );
    return rows.map((r) => r.userId);
  }

  private async notify(organizationId: string, title: string, content: string, metadata: Record<string, unknown>) {
    if (!this.notifications) return;
    const userIds = await this.admins(organizationId).catch(() => [] as string[]);
    await Promise.all(
      userIds.map((userId) =>
        this.notifications!
          .createNotification(organizationId, userId, title, content, 'workflow_alert', metadata)
          .catch((e: any) => this.logger.warn(`Health notification failed: ${e?.message || e}`)),
      ),
    );
  }

  /** Tell owners and admins about problems that were not there before. */
  private async notifyIfWorse(
    instance: InstanceRow,
    previous: MetaCloudNumberHealth | null,
    next: MetaCloudNumberHealth,
  ) {
    const before = new Set(previous ? healthProblems(previous).map((p) => p.key) : []);
    const fresh = healthProblems(next).filter((p) => !before.has(p.key));
    if (!fresh.length) return;
    const label = instance.name || instance.phoneNumber || 'WhatsApp number';
    await this.notify(
      instance.organizationId,
      `WhatsApp number needs attention: ${label}`,
      fresh.map((p) => p.message).join(' '),
      { event: 'whatsapp_number_health', instanceId: instance.id, problems: fresh.map((p) => p.key) },
    );
  }

  private async notifyTemplateChanges(changes: TemplateStatusChange[]) {
    const seen = new Set<string>();
    for (const change of changes) {
      if (!WhatsappTemplatesService.isProblemStatus(change.status)) continue;
      // One alert per org and template, not one per number of the account.
      const key = `${change.organizationId}|${change.name}|${change.language}|${change.status}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const what =
        change.status === 'REJECTED'
          ? 'was rejected by Meta'
          : change.status === 'PAUSED'
            ? 'was paused by Meta for low quality'
            : change.status === 'DISABLED'
              ? 'was disabled by Meta'
              : 'was flagged by Meta and may be paused soon';
      await this.notify(
        change.organizationId,
        `WhatsApp template ${change.name} ${what}`,
        change.reason
          ? `Reason: ${change.reason}. Follow-ups and broadcasts that use it stop until it is fixed.`
          : 'Follow-ups and broadcasts that use it stop until it is fixed.',
        {
          event: 'whatsapp_template_status',
          instanceId: change.whatsappInstanceId,
          templateName: change.name,
          status: change.status,
        },
      );
    }
  }

  /**
   * The Leadhood Meta app's WhatsApp webhook fields. Template status, number quality and account
   * events only arrive when the app is subscribed to them; `fix` adds the missing ones (keeps the
   * callback URL Meta already has).
   */
  async webhookFields(fix = false) {
    if (!metaAppId() || !metaAppSecret()) {
      return { configured: false, subscribed: [] as string[], missing: [...META_WHATSAPP_WEBHOOK_FIELDS], fixed: false };
    }
    let current: Awaited<ReturnType<MetaCloudApiClient['getWhatsappWebhookSubscription']>>;
    try {
      current = await this.api.getWhatsappWebhookSubscription();
    } catch (error) {
      throw new BadRequestException(`Could not read the Meta app webhook: ${metaGraphErrorMessage(error)}`);
    }
    const subscribed = current?.fields || [];
    const missing = META_WHATSAPP_WEBHOOK_FIELDS.filter((f) => !subscribed.includes(f));
    if (!fix || !missing.length) {
      return { configured: !!current, subscribed, missing, fixed: false };
    }
    const verifyToken = metaWebhookVerifyToken();
    if (!current?.callbackUrl || !verifyToken) {
      throw new BadRequestException(
        'Set the WhatsApp webhook callback URL and verify token in the Meta app dashboard first',
      );
    }
    try {
      await this.api.setWhatsappWebhookFields(current.callbackUrl, verifyToken, [
        ...new Set([...subscribed, ...missing]),
      ]);
    } catch (error) {
      throw new BadRequestException(`Meta did not accept the webhook fields: ${metaGraphErrorMessage(error)}`);
    }
    return { configured: true, subscribed: [...new Set([...subscribed, ...missing])], missing: [], fixed: true };
  }
}
