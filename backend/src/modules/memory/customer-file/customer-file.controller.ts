import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import { stripUnsetDtoFields } from '../../../shared/utils/defined-only.util.js';
import type { MemoryViewer } from '../memory.service.js';
import {
  AddCustomerFactDto,
  CorrectBuyerMindDto,
  CorrectCustomerFactDto,
  ImportBusinessFactsDto,
} from '../dto/memory.dto.js';
import { CustomerFileService } from './customer-file.service.js';

/**
 * Customer file (chat brain v3 P5) for the lead page, the inbox side panel and the phone chat card.
 * Same permission rules as the memory API (MemoryService.assertScope); the MCP tools call the same
 * service.
 */
@Controller('memory/customer-file')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class CustomerFileController {
  constructor(private readonly files: CustomerFileService) {}

  private v(req: any): MemoryViewer {
    return dashboardViewerFromReq(req);
  }

  @Get(':leadId')
  view(@Req() req: any, @Param('leadId', ParseUUIDPipe) leadId: string) {
    return this.files.view(this.v(req), leadId);
  }

  @Post(':leadId/facts')
  addFact(
    @Req() req: any,
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @Body() dto: AddCustomerFactDto,
  ) {
    return this.files.addFact(this.v(req), leadId, dto);
  }

  @Patch(':leadId/facts/:factId')
  correctFact(
    @Req() req: any,
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @Param('factId', ParseUUIDPipe) factId: string,
    @Body() dto: CorrectCustomerFactDto,
  ) {
    return this.files.correctFact(
      this.v(req),
      leadId,
      factId,
      stripUnsetDtoFields(dto),
    );
  }

  @Patch(':leadId/buyer-mind')
  correctBuyerMind(
    @Req() req: any,
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @Body() dto: CorrectBuyerMindDto,
  ) {
    return this.files.correctBuyerMind(this.v(req), leadId, dto);
  }

  @Post(':leadId/buyer-mind/refresh')
  @HttpCode(200)
  refresh(@Req() req: any, @Param('leadId', ParseUUIDPipe) leadId: string) {
    return this.files.refreshBuyerMind(this.v(req), leadId);
  }
}

/** Owner / admin: import business facts (P2 seed shape) as trusted org facts. */
@Controller('memory/business-facts')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class BusinessFactsController {
  constructor(private readonly files: CustomerFileService) {}

  @Post('import')
  @HttpCode(200)
  import(@Req() req: any, @Body() dto: ImportBusinessFactsDto) {
    return this.files.importBusinessFacts(dashboardViewerFromReq(req), {
      facts: dto.file,
      dryRun: dto.dryRun,
      includeUnchecked: dto.includeUnchecked,
    });
  }
}
