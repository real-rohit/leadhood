import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { TradingController } from './trading.controller.js';
import { TradingService } from './trading.service.js';
import { TRADING_QUEUE, tradingWorkersDisabled } from './trading.types.js';
// Part A: sourcing, pricing, relay, negotiation, privacy / send, inbound hook, queue worker.
import { TradePhraseService } from './privacy/trade-phrase.service.js';
import { TradeSendService } from './privacy/trade-send.service.js';
import { TradePricingService } from './pricing/trade-pricing.service.js';
import { TradePricingController } from './pricing/trade-pricing.controller.js';
import { TradeQuoteParserService } from './sourcing/trade-quote-parser.service.js';
import { TradeSourcingService } from './sourcing/trade-sourcing.service.js';
import { TradeSourcingController } from './sourcing/trade-sourcing.controller.js';
import { TradeRelayService } from './relay/trade-relay.service.js';
import { TradeRelayController } from './relay/trade-relay.controller.js';
import { TradeNegotiationService } from './negotiation/trade-negotiation.service.js';
import { TradeNegotiationController } from './negotiation/trade-negotiation.controller.js';
import { TradeInboundService } from './trade-inbound.service.js';
import { TradingProcessor } from './trading.processor.js';
import { TRADE_APPROVALS, TRADE_INBOUND, TRADE_KNOWLEDGE } from './trading.ports.js';
// Part B: close / fulfilment / control / knowledge.
import { TradeAlertsService } from './control/trade-alerts.service.js';
import { TradeApprovalsService } from './control/trade-approvals.service.js';
import { TradeControlService } from './control/trade-control.service.js';
import { TradeControlController } from './control/trade-control.controller.js';
import { TRADING_CONTROL_QUEUE, TradingControlProcessor } from './control/trading-control.processor.js';
import { TRADE_ACTIONS_PORT, TRADE_SEND_PORT } from './control/trade-send.port.js';
import { TradeCloseService } from './close/trade-close.service.js';
import { TradeRazorpayService } from './close/trade-razorpay.service.js';
import { TradeCloseController, TradeRazorpayWebhookController } from './close/trade-close.controller.js';
import { TradeFulfilmentService } from './fulfilment/trade-fulfilment.service.js';
import { QcPhotoMatchService } from './fulfilment/qc-photo-match.service.js';
import { TradeFulfilmentController } from './fulfilment/trade-fulfilment.controller.js';
import { TradeKnowledgeService } from './knowledge/trade-knowledge.service.js';
import { TradeKnowledgeController } from './knowledge/trade-knowledge.controller.js';
// Merge bridges between A's and B's ports.
import { TradeActionsBridge, TradeApprovalsBridge, TradeKnowledgeBridge, TradeSendBridge } from './trading-bridge.adapters.js';

/** Queue workers send WhatsApp and spend AI budget: off with DISABLE_BACKGROUND_WORKERS=true / in tests. */
const workerProviders = tradingWorkersDisabled() ? [] : [TradingProcessor, TradingControlProcessor];

/**
 * Trading desk (back-to-back sourcing → relay → negotiation → close → fulfilment). Contract: ./CONTRACT.md.
 * Inbox, template send, storage, vendor and AI services are resolved at call time (ModuleRef) so this
 * module imports none of their modules (no import cycle with the inbox / AI pipeline). A and B reach
 * each other only through the port tokens, bound here by the bridges in trading-bridge.adapters.ts.
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    NotificationsModule,
    OperationsModule,
    forwardRef(() => DocumentsModule),
    BullModule.registerQueue({ name: TRADING_QUEUE }, { name: TRADING_CONTROL_QUEUE }, { name: 'outbound-messages' }),
  ],
  controllers: [
    TradingController,
    TradeSourcingController,
    TradePricingController,
    TradeRelayController,
    TradeNegotiationController,
    TradeControlController,
    TradeCloseController,
    TradeRazorpayWebhookController,
    TradeFulfilmentController,
    TradeKnowledgeController,
  ],
  providers: [
    TradingService,
    TradePhraseService,
    TradeSendService,
    TradePricingService,
    TradeQuoteParserService,
    TradeSourcingService,
    TradeRelayService,
    TradeNegotiationService,
    TradeInboundService,
    TradeAlertsService,
    TradeApprovalsService,
    TradeControlService,
    TradeRazorpayService,
    TradeCloseService,
    QcPhotoMatchService,
    TradeFulfilmentService,
    TradeKnowledgeService,
    TradeSendBridge,
    TradeActionsBridge,
    TradeApprovalsBridge,
    TradeKnowledgeBridge,
    // The AI reply pipeline reaches the inbound hook by this token (ai-agent.service.ts).
    { provide: TRADE_INBOUND, useExisting: TradeInboundService },
    { provide: TRADE_APPROVALS, useExisting: TradeApprovalsBridge },
    { provide: TRADE_KNOWLEDGE, useExisting: TradeKnowledgeBridge },
    { provide: TRADE_SEND_PORT, useExisting: TradeSendBridge },
    { provide: TRADE_ACTIONS_PORT, useExisting: TradeActionsBridge },
    ...workerProviders,
  ],
  exports: [
    TradingService,
    TradeSendService,
    TradeSourcingService,
    TradePricingService,
    TradeRelayService,
    TradeNegotiationService,
    TradeInboundService,
    TradeApprovalsService,
    TradeCloseService,
    TradeFulfilmentService,
    TradeKnowledgeService,
    TradeControlService,
  ],
})
export class TradingModule {}
