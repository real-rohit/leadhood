import {
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator';
import { LeadEnquiriesService } from './lead-enquiries.service';

/**
 * Org-level enquiry board.
 * Kept off LeadsController so Fastify does not route these paths to `GET leads/:id`.
 */
@Controller('enquiries')
@UseGuards(JwtAuthGuard)
export class EnquiriesController {
  constructor(private readonly leadEnquiriesService: LeadEnquiriesService) {}

  @Get()
  async list(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('status') statusRaw?: string,
  ) {
    const status =
      typeof statusRaw === 'string' && statusRaw.trim()
        ? statusRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    return this.leadEnquiriesService.listEnquiries(orgId, userId, role, {
      status,
    });
  }

  /** @deprecated Prefer GET /enquiries?status=sourcing,sourced */
  @Get('sourcing-queue')
  async sourcingQueue(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.leadEnquiriesService.listSourcingQueue(orgId, userId, role);
  }
}
