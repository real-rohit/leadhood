import { Injectable, Logger, Optional } from '@nestjs/common';
import { RedisService } from '../../../core/redis/redis.service.js';
import { DEVICE_NUDGE_CHANNEL, type DeviceNudgeEvent } from './device.constants.js';

/**
 * Socket nudges to a device (cmd, hold:update, task:update, stop, session:end). Published on Redis
 * `device:nudge`; every process's DeviceSocketGateway emits to the device's room if it is connected
 * there. A nudge only says "pull now": losing one costs at most the 1-minute alarm pull.
 */
@Injectable()
export class DeviceNudgeService {
  private readonly logger = new Logger(DeviceNudgeService.name);

  constructor(@Optional() private readonly redis?: RedisService) {}

  async nudge(deviceId: string, event: DeviceNudgeEvent, data: Record<string, unknown> = {}): Promise<void> {
    if (!this.redis || !deviceId) return;
    try {
      await this.redis.getClient().publish(DEVICE_NUDGE_CHANNEL, JSON.stringify({ deviceId, event, data }));
    } catch (err) {
      this.logger.warn(`device nudge failed: ${String(err)}`);
    }
  }

  async nudgeMany(deviceIds: string[], event: DeviceNudgeEvent, data: Record<string, unknown> = {}): Promise<void> {
    for (const id of [...new Set(deviceIds)]) await this.nudge(id, event, data);
  }
}
