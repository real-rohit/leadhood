import { Module } from '@nestjs/common';
import { CallRealtimeListener } from './call-realtime.listener.js';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AgentReportsController } from './agent-reports.controller.js';
import { AgentReportsService } from './agent-reports.service.js';
import { AgentReportsDetailsService } from './agent-reports-details.service.js';
import { PhoneCallEventsService } from './phone-call-events.service.js';
import { CallReportController } from './call-report.controller.js';
import { CallReportService } from './call-report.service.js';
import { CallRecordingsReportService } from './call-recordings-report.service.js';
import { CallReportAlertsService } from './call-report-alerts.service.js';
import { CallReconciliationService } from './call-reconciliation.service.js';
import { LeadAssignmentReportService } from './lead-assignment-report.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';

@Module({
  imports: [DatabaseModule, AuthModule, NotificationsModule],
  controllers: [AgentReportsController, CallReportController],
  providers: [
    CallRealtimeListener,
    AgentReportsService,
    AgentReportsDetailsService,
    PhoneCallEventsService,
    CallReportService,
    CallRecordingsReportService,
    CallReportAlertsService,
    CallReconciliationService,
    LeadAssignmentReportService,
  ],
  exports: [
    AgentReportsService,
    PhoneCallEventsService,
    CallReportService,
    CallRecordingsReportService,
    AgentReportsDetailsService,
    CallReconciliationService,
    LeadAssignmentReportService,
  ],
})
export class AgentReportsModule {}
