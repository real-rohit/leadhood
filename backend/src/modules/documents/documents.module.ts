import { Module, forwardRef } from '@nestjs/common';
import { InboxModule } from '../inbox/inbox.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { DocumentSettingsService } from './document-settings.service.js';
import { ProformaService } from './proforma.service.js';
import {
  AdminHsnController,
  DocumentSettingsController,
  ProformasController,
  PublicProformasController,
} from './documents.controller.js';

/** Proforma invoices + packing lists from leads (generic: templates per org). */
@Module({
  imports: [forwardRef(() => InboxModule), forwardRef(() => LeadsModule), NotificationsModule, OperationsModule],
  controllers: [AdminHsnController, DocumentSettingsController, ProformasController, PublicProformasController],
  providers: [DocumentSettingsService, ProformaService],
  exports: [DocumentSettingsService, ProformaService],
})
export class DocumentsModule {}
