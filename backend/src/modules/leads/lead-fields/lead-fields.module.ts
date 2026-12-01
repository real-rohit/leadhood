import { Global, Module } from '@nestjs/common';
import { LeadFieldsController } from './lead-fields.controller.js';
import { LeadFieldsService } from './lead-fields.service.js';

/** Global: the AI, leads, inbox, follow-ups and MCP all resolve lead facts through it. */
@Global()
@Module({
  controllers: [LeadFieldsController],
  providers: [LeadFieldsService],
  exports: [LeadFieldsService],
})
export class LeadFieldsModule {}
