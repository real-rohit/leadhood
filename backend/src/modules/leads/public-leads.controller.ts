import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { LeadsService } from './leads.service';
import { AgentFeedbackDto } from './dto/agent-feedback.dto';

@Controller('public/leads')
export class PublicLeadsController {
  constructor(private readonly leadsService: LeadsService) {}

  @Get(':id')
  async getLead(@Param('id') id: string) {
    // We fetch the lead without orgId since it's a public magic link endpoint.
    // The ID itself is a UUID acting as a secure token.
    return this.leadsService.getPublicLead(id);
  }

  @Post(':id/agent-feedback')
  @HttpCode(HttpStatus.OK)
  async processAgentFeedback(
    @Param('id') id: string,
    @Body() dto: AgentFeedbackDto,
  ) {
    return this.leadsService.processAgentFeedback(id, dto);
  }
}
