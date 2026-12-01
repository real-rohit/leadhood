import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DatabaseService } from '../../core/database/database.service.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import {
  OPS_STOCK_LOW_EVENT,
  type OpsStockLowEvent,
} from '../operations/forms/stock.service.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';

/**
 * Low stock on WhatsApp: the bell alert is sent by the stock service; this adds the
 * WhatsApp from the notifier number, with the same test mode and daily cap as every
 * other Task Engine alert. Never throws.
 */
@Injectable()
export class TaskEngineStockAlertListener {
  private readonly logger = new Logger(TaskEngineStockAlertListener.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly notifier: TaskEngineNotifierService,
    private readonly settingsService: TaskEngineSettingsService,
  ) {}

  @OnEvent(OPS_STOCK_LOW_EVENT, { async: true })
  async onLow(e: OpsStockLowEvent) {
    try {
      const ctx = {
        orgId: e.orgId,
        settings: await this.settingsService.get(e.orgId),
        timeZone: await loadOrgTimezone(this.dbService.db, e.orgId),
      };
      await this.notifier.notify(ctx, e.userIds, {
        title: `Low stock: ${e.itemName}`,
        text: `${e.itemName} is at ${e.onHand} ${e.unit}. Reorder level is ${e.level} ${e.unit}.`,
        channels: ['whatsapp'],
        kind: 'stock_low',
      });
    } catch (err: any) {
      this.logger.warn(`Low-stock WhatsApp for ${e.itemId} failed: ${err?.message || err}`);
    }
  }
}
