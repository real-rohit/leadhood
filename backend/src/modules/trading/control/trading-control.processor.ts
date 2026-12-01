import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { TradeApprovalsService } from './trade-approvals.service.js';
import { TradeControlService } from './trade-control.service.js';
import { TradeFulfilmentService } from '../fulfilment/trade-fulfilment.service.js';
import { TradeKnowledgeService } from '../knowledge/trade-knowledge.service.js';

/**
 * Timed jobs of the close / fulfilment / control / knowledge parts. Own queue (`trading-control`),
 * so A's `trading` processor never takes these jobs. Registered only when !tradingWorkersDisabled().
 */
export const TRADING_CONTROL_QUEUE = 'trading-control';

const SCHEDULES: { name: string; pattern: string }[] = [
  // SLA watcher, approval expiry, QC follow-ups, auto close after the claim window.
  { name: 'sweep', pattern: '*/5 * * * *' },
  // 09:00 brief: hourly tick, each org sends at its own 09:00 once.
  { name: 'daily-brief', pattern: '2 * * * *' },
  // Rate Index of yesterday (UTC) + Stone Gyaan learning from answered relay threads.
  { name: 'rate-index', pattern: '20 0 * * *' },
  // Autonomy promotion suggestions, Mondays.
  { name: 'autonomy-promotion', pattern: '0 4 * * 1' },
];

@Injectable()
@Processor(TRADING_CONTROL_QUEUE, { concurrency: 1 })
export class TradingControlProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(TradingControlProcessor.name);

  constructor(
    @InjectQueue(TRADING_CONTROL_QUEUE) private readonly queue: Queue,
    private readonly approvals: TradeApprovalsService,
    private readonly control: TradeControlService,
    private readonly fulfilment: TradeFulfilmentService,
    private readonly knowledge: TradeKnowledgeService,
  ) {
    super();
  }

  async onModuleInit() {
    for (const s of SCHEDULES) {
      try {
        await this.queue.add(s.name, {}, { repeat: { pattern: s.pattern }, jobId: `trading-control-${s.name}`, removeOnComplete: true, removeOnFail: true });
      } catch (e) {
        this.logger.error(`Could not schedule ${s.name}: ${(e as Error).message}`);
      }
    }
  }

  async process(job: Job): Promise<unknown> {
    const now = new Date();
    switch (job.name) {
      case 'sweep': {
        const sla = await this.control.slaSweep(now);
        const expired = await this.approvals.expireDue(now);
        const qc = await this.fulfilment.qcFollowUps(now);
        const closed = await this.fulfilment.autoClose(now);
        return { sla, expired, qc, closed };
      }
      case 'daily-brief':
        return { sent: await this.control.dailyBriefTick(now) };
      case 'rate-index': {
        const day = new Date(now.getTime() - 86400_000).toISOString().slice(0, 10);
        const points = await this.knowledge.buildRateIndex(day);
        const learned = await this.knowledge.learnFromRelay(new Date(now.getTime() - 2 * 86400_000));
        return { day, points, learned };
      }
      case 'autonomy-promotion':
        await this.control.promotionTick();
        return { ok: true };
    }
    return { skipped: job.name };
  }
}
