import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EventPayloads } from './event-contracts.js';

@Injectable()
export class EventBusService {
  private readonly logger = new Logger(EventBusService.name);

  constructor(private readonly eventEmitter: EventEmitter2) {}

  /**
   * Dispatch an event safely using the type-safe contract
   */
  async dispatch<K extends keyof EventPayloads>(
    event: K,
    payload: EventPayloads[K],
  ): Promise<void> {
    this.logger.debug(`Dispatching event: ${event}`, {
      organizationId: payload.organizationId,
    });
    await this.eventEmitter.emitAsync(event, payload);
  }
}
