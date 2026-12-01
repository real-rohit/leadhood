import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,

  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  ParseIntPipe,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator';
import { LeadsService } from './leads.service';
import { LeadRoutingService } from './routing/lead-routing.service.js';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { UpdateAiFactsDto } from './dto/update-ai-facts.dto';
import { UpdateLeadFieldsDto } from './dto/update-lead-fields.dto';
import { ResolveFieldConflictDto } from './dto/resolve-field-conflict.dto';
import { MarkCustomerDto } from './dto/visit-sale.dto';
import { FormLeadLinkService } from './form-lead-link.service.js';
import { LeadQueryDto } from './dto/lead-query.dto';
import { AddNoteDto } from './dto/add-note.dto';
import { AssignLeadDto } from './dto/assign-lead.dto';
import { UpdateProductsDto } from './dto/update-products.dto';
import { UpdateAiStatusDto } from './dto/update-ai-status.dto';
import { AiFilterRequestDto } from './dto/ai-filter.dto';
import { CreateFilterPresetDto } from './dto/filter-preset.dto';
import { LeadImportJobsService } from './lead-import-jobs.service.js';
import { CreateLeadImportDto, UploadLeadImportChunkDto, ImportLeadsDto } from './dto/import-leads.dto';
import { CreateEnquiryDto } from './dto/create-enquiry.dto';
import { ReviewEnquiryDto } from './dto/review-enquiry.dto';
import { SubmitMarketQuoteDto } from './dto/submit-market-quote.dto';
import { LeadFilterService } from './filter/lead-filter.service';
import { LeadFilterPresetsService } from './filter/lead-filter-presets.service';
import { LeadFieldInsightsService } from './filter/lead-field-insights.service';
import { LeadEnquiriesService } from './lead-enquiries.service';

@Controller('leads')
@UseGuards(JwtAuthGuard)
export class LeadsController {
  constructor(
    private readonly leadRouting: LeadRoutingService,
    private readonly leadsService: LeadsService,
    private readonly leadImportJobs: LeadImportJobsService,
    private readonly leadFilterService: LeadFilterService,
    private readonly leadFilterPresetsService: LeadFilterPresetsService,
    private readonly leadFieldInsightsService: LeadFieldInsightsService,
    private readonly leadEnquiriesService: LeadEnquiriesService,
    private readonly formLeadLink: FormLeadLinkService,
  ) {}

  /** Bulk reassign leads (no hard cap). Owner/admin/manager. */
  @Post('bulk-reassign')
  @HttpCode(HttpStatus.OK)
  async bulkReassign(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body()
    body: {
      leadIds?: string[];
      assignedUserId?: string | null;
      /** Reassign every lead currently assigned to this user (or 'unassigned'). */
      fromAssignedUserId?: string | null;
    },
  ) {
    return this.leadsService.bulkReassign(
      orgId,
      userId,
      body.leadIds || [],
      body.assignedUserId ?? null,
      { userId, role },
      { fromAssignedUserId: body.fromAssignedUserId },
    );
  }

  @Post('ai-filter')
  @HttpCode(HttpStatus.OK)
  async aiFilter(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: AiFilterRequestDto,
  ) {
    if (dto.execute) {
      return this.leadFilterService.searchWithNaturalLanguage(
        orgId,
        dto.query,
        { page: 1, limit: 15 },
        { userId, role },
      );
    }
    return this.leadFilterService.parseQuery(orgId, dto.query);
  }

  @Get('filter-catalog')
  async filterCatalog(@CurrentUser('organizationId') orgId: string) {
    return this.leadFilterService.getCatalog(orgId);
  }

  @Get('filter-presets')
  async listFilterPresets(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.leadFilterPresetsService.list(orgId, userId, role);
  }

  @Post('filter-presets')
  @HttpCode(HttpStatus.CREATED)
  async createFilterPreset(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateFilterPresetDto,
  ) {
    return this.leadFilterPresetsService.create(orgId, userId, role, dto);
  }

  @Delete('filter-presets/:presetId')
  async deleteFilterPreset(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('presetId') presetId: string,
  ) {
    return this.leadFilterPresetsService.remove(orgId, userId, role, presetId);
  }

  @Get('field-insights')
  async fieldInsights(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.leadFieldInsightsService.getInsights(orgId, userId, role);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateLeadDto,
  ) {
    const lead: any = await this.leadsService.create(orgId, userId, dto, { userId, role });
    // No agent picked by a manager → Lead Routing Rules decide.
    if (lead?.id && !dto.assignedUserId && role !== 'agent') {
      const routed = await this.leadRouting.onLeadCreated(orgId, lead.id);
      if (routed) return { ...lead, assignedUserId: routed, routedByRule: true };
    }
    return lead;
  }

  /** Bulk import leads (CSV / paste list). Pass dryRun=true for preview. */
  @Post('import')
  @HttpCode(HttpStatus.OK)
  async importLeads(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: ImportLeadsDto,
  ) {
    return this.leadsService.importLeads(orgId, userId, dto, { userId, role });
  }

  @Post('import-jobs')
  async createImportJob(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateLeadImportDto,
  ) { return this.leadImportJobs.create(orgId, userId, dto); }

  @Put('import-jobs/:id/chunks/:index')
  async uploadImportChunk(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Body() dto: UploadLeadImportChunkDto,
  ) { return this.leadImportJobs.upload(id, index, orgId, userId, dto); }

  @Post('import-jobs/:id/verify')
  @HttpCode(HttpStatus.ACCEPTED)
  async verifyImportJob(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) { return this.leadImportJobs.start(id, orgId, userId, true); }

  @Post('import-jobs/:id/commit')
  @HttpCode(HttpStatus.ACCEPTED)
  async commitImportJob(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) { return this.leadImportJobs.start(id, orgId, userId, false); }

  @Get('import-jobs/:id')
  async importJobStatus(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('phase') phase?: string,
  ) { return this.leadImportJobs.status(id, orgId, userId, phase !== 'import'); }

  @Get()
  async findAll(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: LeadQueryDto,
  ) {
    return this.leadsService.findAll(orgId, query, { userId, role });
  }

  /** First page of each pipeline column (stageId = CSV of columns) in one request. */
  @Get('board')
  async findBoard(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: LeadQueryDto,
  ) {
    return this.leadsService.findBoard(orgId, query, { userId, role });
  }

  /** Distinct lead tags for filter dropdowns. */
  @Get('tags')
  async listTags(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.leadsService.listTags(orgId, { userId, role });
  }

  /** One Lead Source list for every filter: Manual / Import / IndiaMART + WhatsApp numbers + IG / FB pages. */
  @Get('sources')
  async getLeadSources(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.leadsService.getLeadSourceOptions(orgId, { userId, role });
  }

  /** Operations Forms linked to leads (phone question), with lead counts — the Filled form filter. */
  @Get('linked-forms')
  async listLinkedForms(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.formLeadLink.listLinkedForms(orgId, { userId, role });
  }

  @Get('facets')
  async getFilterFacets(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: LeadQueryDto,
  ) {
    return this.leadsService.getFilterFacets(orgId, query, { userId, role });
  }

  /**
   * Leads waiting because AI provider/quota was unavailable (not escalations).
   */
  @Get('ai-provider-waiting')
  async listAiProviderWaiting(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.leadsService.listAiProviderWaiting(orgId, { userId, role });
  }

  /**
   * Resume AI on provider-waiting leads after quota recharge / provider recovery.
   */
  @Post('ai-provider-waiting/resume')
  @HttpCode(HttpStatus.OK)
  async resumeAiProviderWaiting(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body?: { leadIds?: string[]; limit?: number },
  ) {
    return this.leadsService.resumeAiProviderWaiting(
      orgId,
      userId,
      { userId, role },
      body,
    );
  }

  @Get(':id')
  async findOne(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.leadsService.findOne(orgId, id, { userId, role });
  }

  @Put(':id')
  async update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateLeadDto,
  ) {
    return this.leadsService.update(orgId, userId, id, dto, { userId, role });
  }

  /** Agent sets / clears Lead Fields on a lead (web lead page, mobile profile). */
  @Patch(':id/fields')
  async updateLeadFields(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateLeadFieldsDto,
  ) {
    return this.leadsService.updateLeadFields(orgId, userId, id, dto.values, {
      userId,
      role,
    });
  }

  /** Agent picks "form" or "chat" for a field the AI was not allowed to overwrite (audit R7). */
  @Post(':id/field-conflicts/resolve')
  async resolveFieldConflict(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: ResolveFieldConflictDto,
  ) {
    return this.leadsService.resolveFieldConflict(orgId, userId, id, dto.key, dto.pick, { userId, role });
  }

  @Patch(':id/ai-facts')
  async updateAiFacts(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateAiFactsDto,
  ) {
    return this.leadsService.updateAiFacts(orgId, userId, id, dto, {
      userId,
      role,
    });
  }

  @Patch(':id/nurture')
  async updateNurture(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: {
      segmentId?: string | null;
      intentIds?: string[];
      engagementStatusId?: string | null;
      nurtureDeliveryState?: string;
      /** Owner/admin: keep the type but let the AI change it again. */
      unlockSegment?: boolean;
      /** Keep the current type and drop the AI disagreement. */
      dismissConflict?: boolean;
      /** Not this type: clear it and remember the rejected guess for 30 days. */
      rejectSegment?: boolean;
    },
  ) {
    return this.leadsService.updateNurtureFields(
      orgId,
      userId,
      id,
      dto,
      { userId, role },
    );
  }


  @Put(':id/assign')
  async assign(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: AssignLeadDto,
  ) {
    return this.leadsService.assign(orgId, userId, id, dto, { userId, role });
  }

  @Post(':id/notes')
  @HttpCode(HttpStatus.CREATED)
  async addNote(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: AddNoteDto,
  ) {
    return this.leadsService.addNote(orgId, userId, id, dto, { userId, role });
  }

  /** Log a phone call / call recording against a lead (mobile call import). */
  @Post(':id/call-log')
  @HttpCode(HttpStatus.CREATED)
  async logCall(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body()
    body: {
      summary?: string;
      fileName?: string;
      mediaUrl?: string;
      conversationId?: string;
      calledAt?: string;
      startedAt?: string;
      endedAt?: string;
      durationSeconds?: number;
      callDirection?: string;
      sourceFingerprint?: string;
      phone?: string;
    },
  ) {
    return this.leadsService.logCallActivity(orgId, userId, id, body, {
      userId,
      role,
    });
  }

  @Put(':id/products')
  async updateProducts(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateProductsDto,
  ) {
    return this.leadsService.updateProducts(orgId, userId, id, dto, {
      userId,
      role,
    });
  }

  @Get(':id/enquiries')
  async listEnquiries(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.leadEnquiriesService.listForLead(orgId, id, { userId, role });
  }

  @Post(':id/enquiries')
  async createEnquiry(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: CreateEnquiryDto,
  ) {
    return this.leadEnquiriesService.createManual(orgId, userId, id, dto, {
      userId,
      role,
    });
  }

  @Post(':id/enquiries/:enquiryId/review')
  @HttpCode(HttpStatus.OK)
  async reviewEnquiry(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Param('enquiryId') enquiryId: string,
    @Body() dto: ReviewEnquiryDto,
  ) {
    return this.leadEnquiriesService.review(
      orgId,
      userId,
      id,
      enquiryId,
      dto,
      { userId, role },
    );
  }

  @Post(':id/enquiries/:enquiryId/market-quote')
  @HttpCode(HttpStatus.OK)
  async submitMarketQuote(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Param('enquiryId') enquiryId: string,
    @Body() dto: SubmitMarketQuoteDto,
  ) {
    return this.leadEnquiriesService.submitMarketQuote(
      orgId,
      userId,
      role,
      id,
      enquiryId,
      dto,
    );
  }

  @Put(':id/ai-status')
  async updateAiStatus(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateAiStatusDto,
  ) {
    return this.leadsService.updateAiStatus(orgId, userId, id, dto, {
      userId,
      role,
    });
  }

  @Delete(':id')
  async remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.leadsService.remove(orgId, userId, id, { userId, role });
  }

  @Post(':id/block')
  @HttpCode(HttpStatus.OK)
  async block(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.leadsService.blockContact(orgId, userId, id, { userId, role });
  }

  @Post(':id/mark-customer')
  @HttpCode(HttpStatus.OK)
  async markAsCustomer(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() body: MarkCustomerDto,
  ) {
    return this.leadsService.markAsCustomer(
      orgId,
      userId,
      id,
      { userId, role },
      body?.value,
      { valueSkipped: body?.valueSkipped === true },
    );
  }
}
