import { Module, forwardRef } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { CommerceController } from './commerce.controller.js';
import { LeadCartsService } from './lead-carts.service.js';
import { WhatsappCommerceModule } from './whatsapp-commerce.module.js';

/** Catalog + order in chat (Meta 360 WS6): carts on leads and their REST routes. */
@Module({
  imports: [WhatsappCommerceModule, forwardRef(() => DocumentsModule), NotificationsModule],
  controllers: [CommerceController],
  providers: [LeadCartsService],
  exports: [LeadCartsService, WhatsappCommerceModule],
})
export class CommerceModule {}
