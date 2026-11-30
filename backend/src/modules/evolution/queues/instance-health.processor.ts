import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { EvolutionProvider } from '../providers/evolution.provider.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { eq } from 'drizzle-orm';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { mapEvolutionStateToStatus } from '../utils/evolution-connection-state.util.js';
import { hideForNewInstancePhone } from '../../organizations/org-phone-hide.util.js';

@Injectable()
@Processor('instance-health')
export class InstanceHealthProcessor extends WorkerHost {
  private readonly logger = new Logger(InstanceHealthProcessor.name);

  constructor(
    private readonly evolutionProvider: EvolutionProvider,
    private readonly evolutionApiClient: EvolutionApiClient,
    private readonly db: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
  ) {
    super();
  }

  async process(job: Job<{ instanceId: string }>) {
    const { instanceId } = job.data;

    try {
      const [instance] = await this.db.db
        .select()
        .from(whatsappInstances)
        .where(eq(whatsappInstances.id, instanceId));

      if (!instance) return;

      const state = await this.evolutionProvider.getConnectionState(
        instance.providerInstanceId,
      );

      const mappedState = mapEvolutionStateToStatus(state);

      let phoneNumber = instance.phoneNumber;
      if (mappedState === 'CONNECTED' && !phoneNumber) {
        // Fetch phone number from API list
        const apiInstances = await this.evolutionApiClient.fetchInstances();
        const apiInstance = apiInstances.find(
          (ai: any) => ai.name === instance.providerInstanceId,
        );
        if (apiInstance) {
          const rawNum =
            apiInstance.number ||
            (apiInstance.ownerJid ? apiInstance.ownerJid.split('@')[0] : null);
          if (rawNum) {
            phoneNumber = rawNum;
          }
        }
      }

      if (
        mappedState !== instance.status ||
        phoneNumber !== instance.phoneNumber
      ) {
        await this.db.db
          .update(whatsappInstances)
          .set({ status: mappedState, phoneNumber })
          .where(eq(whatsappInstances.id, instanceId));
        // A newly known phone is the org's own: hide its existing chats and leads.
        void hideForNewInstancePhone(this.db.db, instance, phoneNumber, {
          realtime: this.realtimeGateway,
          logger: this.logger,
        });

        this.realtimeGateway.emitToOrganization(
          instance.organizationId,
          'instance.status.changed',
          {
            instanceId: instance.id,
            status: mappedState,
            phoneNumber,
          },
        );
      }
    } catch (error: any) {
      this.logger.error(
        `Health check failed for instance ${instanceId}`,
        error.stack,
      );
    }
  }
}
