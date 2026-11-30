import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../../core/redis/redis.service.js';

@Injectable()
export class MessageDeduplicationService {
  private readonly logger = new Logger(MessageDeduplicationService.name);

  constructor(private readonly redisService: RedisService) {}

  async isDuplicate(messageId: string): Promise<boolean> {
    const key = `processed_message:${messageId}`;
    const exists = await this.redisService.get(key);
    return !!exists;
  }

  /**
   * Atomically claim a message id for processing.
   * Returns true if this worker should process it; false if already claimed.
   */
  async claimForProcessing(
    messageId: string,
    ttlSeconds: number = 86400,
  ): Promise<boolean> {
    const key = `processed_message:${messageId}`;
    const claimed = await this.redisService.setIfNotExists(
      key,
      '1',
      ttlSeconds,
    );
    if (!claimed) {
      this.logger.debug(`Duplicate message skipped: ${messageId}`);
    }
    return claimed;
  }

  async markAsProcessed(
    messageId: string,
    ttlSeconds: number = 86400,
  ): Promise<void> {
    const key = `processed_message:${messageId}`;
    await this.redisService.set(key, '1', ttlSeconds);
  }
}
