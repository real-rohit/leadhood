import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { TRADING_QUEUE, tradingWorkersDisabled } from './trading.types.js';
import { TRADING_JOBS, type TradingJobData } from './trading-jobs.js';
import { TradeSourcingService } from './sourcing/trade-sourcing.service.js';
import { TradeRelayService } from './relay/trade-relay.service.js';
import { TradeNegotiationService } from './negotiation/trade-negotiation.service.js';

/**
 * The one worker of the `trading` queue (CONTRACT.md). Registered only when background workers are on
 * (trading.module.ts `workerProviders`). Part B adds its job names to trading-jobs.ts and a case here.
 */
@Processor(TRADING_QUEUE, { concurrency: 2 })
export class TradingProcessor extends WorkerHost {
  private readonly logger = new Logger(TradingProcessor.name);

  constructor(
    private readonly sourcing: TradeSourcingService,
    private readonly relay: TradeRelayService,
    private readonly negotiation: TradeNegotiationService,
  ) {
    super();
  }

  async process(job: Job<TradingJobData>): Promise<unknown> {
    if (tradingWorkersDisabled()) return null;
    const d = job.data;
    try {
      switch (job.name) {
        case TRADING_JOBS.RFQ_SEND:
          return d.rfqId ? await this.sourcing.runRfqSend(d.orgId, d.rfqId) : null;
        case TRADING_JOBS.RFQ_REMINDER:
          return d.rfqId ? await this.sourcing.runRfqReminder(d.orgId, d.rfqId) : null;
        case TRADING_JOBS.RFQ_NO_REPLY:
          return d.rfqId ? await this.sourcing.runRfqNoReply(d.orgId, d.rfqId) : null;
        case TRADING_JOBS.RFQ_WAVE_CHECK:
          return d.dealItemId ? await this.sourcing.runWaveCheck(d.orgId, d.dealItemId, d.wave ?? 1) : null;
        case TRADING_JOBS.RELAY_TIMEOUT:
          return d.threadId ? await this.relay.onTimeout(d.orgId, d.threadId) : null;
        case TRADING_JOBS.NEGOTIATION_VENDOR_TIMEOUT:
          return d.dealId ? await this.negotiation.onVendorTimeout(d.orgId, d.dealId, d.askedAt) : null;
        default:
          this.logger.warn(`unknown trading job ${job.name}`);
          return null;
      }
    } catch (err) {
      // No retries: a timed trade step that failed is logged; the SLA watcher (part B) picks the deal up.
      this.logger.warn(`trading job ${job.name} (${job.id}) failed: ${String((err as Error)?.message || err)}`);
      return null;
    }
  }
}
