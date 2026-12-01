import { Module } from '@nestjs/common';
import { MetaCloudApiClient } from '../evolution/providers/meta-cloud-api.client.js';
import { WhatsappCommerceService } from './whatsapp-commerce.service.js';

/**
 * Product / catalog messages on WhatsApp Cloud API numbers. Kept on its own (database, realtime and
 * the Meta token service are global) so the chat AI and MCP can import it without a module cycle.
 */
@Module({
  providers: [MetaCloudApiClient, WhatsappCommerceService],
  exports: [WhatsappCommerceService],
})
export class WhatsappCommerceModule {}
