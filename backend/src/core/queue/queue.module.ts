import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import IORedis from 'ioredis';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        // One Redis connection shared by every queue (BullMQ reuses a passed-in client; a worker
        // makes its own blocking copy). Without this each of the ~40 queues opens its own, which
        // is over the 50-connection limit of a small Redis such as Render's free Key Value.
        connection: new IORedis(configService.get<string>('REDIS_URL')!, {
          maxRetriesPerRequest: null,
          // Reconnect at most once every 15 seconds to prevent logs spam and CPU/IO starvation
          retryStrategy: () => 15000,
        }),
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 1000,
          },
          removeOnComplete: { age: 24 * 3600 }, // Keep completed jobs for 24 hours
          removeOnFail: { age: 7 * 24 * 3600 }, // Keep failed jobs for 7 days
        },
      }),
      inject: [ConfigService],
    }),
    BullModule.registerQueue(
      { name: 'ai-processing' },
      { name: 'workflow-execution' },
      { name: 'notifications' },
      { name: 'message-dispatch' },
      { name: 'evolution-webhooks' },
      { name: 'message-processing' },
      { name: 'message-aggregation' },
      { name: 'media-ingest' },
      { name: 'outbound-messages' },
      { name: 'instance-health' },
      { name: 'memory-extraction' },
      { name: 'followups' },
      { name: 'escalation-reminders' },
      { name: 'ai-auto-resume' },
      { name: 'indiamart-pull' },
      { name: 'product-embed' },
      { name: 'catalog-sync' },
      { name: 'instagram-token-refresh' },
      { name: 'messenger-token-health' },
      { name: 'group-bot' },
      { name: 'support-desk' },
    ),
  ],
  exports: [BullModule],
})
export class QueueModule {}
