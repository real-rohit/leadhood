import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { organizationMemberships } from '../../../core/database/schema/index.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { DomainEventsService } from '../../ai-employees/events/domain-events.service.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { checkLinkedNumber, type WrongNumberMeta } from '../utils/linked-number.util.js';

type Instance = typeof whatsappInstances.$inferSelect;

export const WRONG_NUMBER_TITLE = 'A WhatsApp number was linked with the wrong phone';
export const WRONG_NUMBER_CONTENT =
  'The QR was scanned with a different WhatsApp number than the one saved, so Leadhood unlinked it before any message went out from the wrong number. Open Social Media → WhatsApp, press Reconnect on that number and scan the QR with the WhatsApp of the saved number.';

/**
 * Stops a WhatsApp number from sending when its QR was scanned with a different phone than the
 * number saved for it (2026-11-21, Stone eXpert: "Chotu Ji 2" sent from 7339822033 for 3 days).
 * Called on every "open" (connection webhook) and by the 10-minute status reconcile.
 */
@Injectable()
export class WrongNumberGuardService {
  private readonly logger = new Logger(WrongNumberGuardService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly evolutionApi: EvolutionApiClient,
    private readonly realtime: RealtimeGateway,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly domainEvents?: DomainEventsService,
  ) {}

  /**
   * 'blocked' = a wrong phone is linked: the number was unlinked and marked DISCONNECTED, the
   * caller must not mark it connected. 'ok' = right phone (or nothing to compare).
   */
  async checkOpen(instance: Instance, linkedRaw: unknown): Promise<'blocked' | 'ok'> {
    if (instance.provider !== 'evolution') return 'ok';
    const check = checkLinkedNumber(instance.phoneNumber, linkedRaw);
    const meta = (instance.metadata ?? {}) as Record<string, any>;

    if (check.kind !== 'mismatch') {
      if (check.kind === 'match' && meta.wrongNumber) {
        // The right phone is linked now: drop the warning.
        await this.db.db
          .update(whatsappInstances)
          .set({ metadata: sql`coalesce(${whatsappInstances.metadata}, '{}'::jsonb) - 'wrongNumber'` })
          .where(eq(whatsappInstances.id, instance.id))
          .catch(() => undefined);
      }
      return 'ok';
    }

    const prev = meta.wrongNumber as WrongNumberMeta | undefined;
    const alreadyKnown = prev?.linked === check.linked && instance.status === 'DISCONNECTED';
    const now = new Date().toISOString();
    const wrongNumber: WrongNumberMeta = {
      expected: check.expected,
      linked: check.linked,
      at: alreadyKnown && prev?.at ? prev.at : now,
    };

    this.logger.warn(
      `Wrong phone linked to ${instance.providerInstanceId} (${instance.name}): saved ${check.expected}, linked ${check.linked}. Unlinking it.`,
    );
    await this.db.db
      .update(whatsappInstances)
      .set({
        status: 'DISCONNECTED',
        // connectionEventAt is left alone: it holds Evolution's event clock, not ours.
        metadata: sql`coalesce(${whatsappInstances.metadata}, '{}'::jsonb) || jsonb_build_object('wrongNumber', ${JSON.stringify(wrongNumber)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(whatsappInstances.id, instance.id));

    // Unlink the wrong phone so nothing more goes out from it (needs a new QR scan).
    await this.evolutionApi.logoutInstance(instance.providerInstanceId).catch(() => undefined);

    this.realtime.emitToOrganization(instance.organizationId, 'instance.status.changed', {
      instanceId: instance.id,
      status: 'DISCONNECTED',
      phoneNumber: instance.phoneNumber,
      wrongNumber,
    });
    if (alreadyKnown) return 'blocked';

    if (instance.status !== 'DISCONNECTED') {
      void this.domainEvents
        ?.whatsappNumberDisconnected({
          organizationId: instance.organizationId,
          instanceId: instance.id,
          provider: 'evolution',
          loggedOut: true,
          at: now,
        })
        .catch(() => undefined);
    }
    await this.notify(instance, wrongNumber).catch((e: any) =>
      this.logger.warn(`Wrong-number notification failed: ${e?.message || e}`),
    );
    return 'blocked';
  }

  private async notify(inst: Instance, wrongNumber: WrongNumberMeta) {
    if (!this.notifications) return;
    const admins = await this.db.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, inst.organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      )
      .catch(() => [] as Array<{ userId: string }>);
    const userIds = [
      ...new Set([...admins.map((a) => a.userId), ...(inst.ownedByUserId ? [inst.ownedByUserId] : [])]),
    ];
    await Promise.all(
      userIds.map((userId) =>
        this.notifications!.createNotification(
          inst.organizationId,
          userId,
          WRONG_NUMBER_TITLE,
          WRONG_NUMBER_CONTENT,
          'workflow_alert',
          {
            event: 'whatsapp_wrong_number',
            instanceId: inst.id,
            instanceName: inst.name,
            phoneNumber: inst.phoneNumber,
            expected: wrongNumber.expected,
            linked: wrongNumber.linked,
            link: '/dashboard/social?tab=whatsapp',
          },
        ),
      ),
    );
  }
}
