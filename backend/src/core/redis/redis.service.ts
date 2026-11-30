import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis;

  constructor(private configService: ConfigService) {
    const redisUrl = this.configService.get<string>('REDIS_URL')!;

    this.client = new Redis(redisUrl, {
      maxRetriesPerRequest: null, // Essential setting for BullMQ
      enableReadyCheck: true,
      retryStrategy: (times: number) => {
        // Reconnect at most once every 15 seconds to prevent logging spam and CPU/IO starvation
        return 15000;
      },
      reconnectOnError: (err) => {
        const targetError = 'READONLY';
        if (err.message.includes(targetError)) {
          return true;
        }
        return false;
      },
    });

    let lastLogTime = 0;
    this.client.on('error', (err) => {
      const now = Date.now();
      if (now - lastLogTime > 10000) {
        this.logger.warn(`Redis connection error: ${err.message} (further errors throttled for 10s)`);
        lastLogTime = now;
      }
    });

    this.client.on('connect', () => {
      this.logger.log('Redis client connecting...');
    });

    this.client.on('ready', () => {
      this.logger.log('Redis client is ready.');
    });
  }

  onModuleInit() {
    // Connection is automatically initiated by constructor, but we can verify it's open
  }

  async onModuleDestroy() {
    this.logger.log('Closing Redis connection...');
    await this.client.quit();
    this.logger.log('Redis connection closed.');
  }

  /**
   * Returns the raw ioredis instance.
   */
  getClient(): Redis {
    return this.client;
  }

  /**
   * Set string value in Redis with optional TTL (in seconds)
   */
  async set(key: string, value: string, ttlSeconds?: number): Promise<'OK'> {
    if (ttlSeconds) {
      return this.client.set(key, value, 'EX', ttlSeconds);
    }
    return this.client.set(key, value);
  }

  /**
   * Atomically set key only if missing. Returns true when this caller claimed it.
   */
  async setIfNotExists(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  /**
   * Get string value from Redis
   */
  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  /**
   * Delete a key from Redis
   */
  async del(key: string): Promise<number> {
    return this.client.del(key);
  }

  /**
   * Set hash fields
   */
  async hset(key: string, field: string, value: string): Promise<number> {
    return this.client.hset(key, field, value);
  }

  /**
   * Get hash field
   */
  async hget(key: string, field: string): Promise<string | null> {
    return this.client.hget(key, field);
  }

  /**
   * Delete hash field
   */
  async hdel(key: string, field: string): Promise<number> {
    return this.client.hdel(key, field);
  }
}
