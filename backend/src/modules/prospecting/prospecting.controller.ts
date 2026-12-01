import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { ProspectingService, type ProspectingActor } from './prospecting.service.js';
import { ResearchService } from './research.service.js';
import { MAX_PEOPLE_MAX, MAX_PEOPLE_MIN, VERIFIERS } from './prospecting.util.js';

class SettingsDto {
  @IsString() @MaxLength(300) @IsOptional() apolloApiKey?: string;
  @IsIn(VERIFIERS) @IsOptional() verifier?: string;
  @IsString() @MaxLength(300) @IsOptional() verifierApiKey?: string;
  @IsBoolean() @IsOptional() allowRisky?: boolean;
  @IsString() @MaxLength(300) @IsOptional() scrapingdogApiKey?: string;
  @IsIn(['watch', 'approve', 'auto']) @IsOptional() outreachMode?: string;
  @IsInt() @Min(1) @Max(500) @IsOptional() autoDailyCap?: number;
}

class ConnectKeyDto {
  @IsString() @MinLength(8) @MaxLength(200) key!: string;
}

class TestDto {
  @IsIn(['apollo', 'scrapingdog']) @IsOptional() provider?: 'apollo' | 'scrapingdog';
}

class PreviewDto {
  @IsObject() filters!: Record<string, unknown>;
  @IsInt() @Min(MAX_PEOPLE_MIN) @Max(MAX_PEOPLE_MAX) @IsOptional() maxPeople?: number;
}

class CreateListDto {
  @IsString() @MaxLength(200) name!: string;
  @IsObject() filters!: Record<string, unknown>;
  @IsInt() @Min(MAX_PEOPLE_MIN) @Max(MAX_PEOPLE_MAX) @IsOptional() maxPeople?: number;
  @IsInt() @Min(0) @IsOptional() matchedTotal?: number;
}

class DraftDto {
  @IsString() @MaxLength(2000) goal!: string;
}

class ResearchListDto {
  @IsString() @MaxLength(200) name!: string;
  @IsObject() brief!: Record<string, unknown>;
  @IsInt() @Min(1) @Max(100) @IsOptional() maxCompanies?: number;
}

class BriefDto {
  @IsObject() brief!: Record<string, unknown>;
}

class ReviewDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('4', { each: true }) ids!: string[];
  @IsIn(['approved', 'rejected', 'found']) status!: string;
}

class OpenerDto {
  @IsString() @MaxLength(400) opener!: string;
}

class LinkedinDto {
  @IsArray() @ArrayMaxSize(1000) @IsUUID('4', { each: true }) @IsOptional() ids?: string[];
}

/**
 * Marketing → Prospecting: people lists from Apollo with the org's own keys, work emails found and
 * checked, then sent to the LinkedIn queue or downloaded. Nothing here sends mail or messages.
 * Same service as MCP.
 */
@Controller('marketing/prospecting')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class ProspectingController {
  constructor(
    private readonly prospecting: ProspectingService,
    private readonly research: ResearchService,
  ) {}

  private actor(user: any): ProspectingActor {
    return { organizationId: user.organizationId, userId: user.id ?? user.userId ?? null, role: user.role };
  }

  @Get('settings')
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.prospecting.getSettings(orgId);
  }

  @Patch('settings')
  updateSettings(@CurrentUser() user: any, @Body() dto: SettingsDto) {
    return this.prospecting.updateSettings(this.actor(user), { ...dto });
  }

  /** Tests a Scrapingdog key first and saves it only when Scrapingdog accepts it. */
  @Post('settings/scrapingdog-key')
  connectScrapingdog(@CurrentUser() user: any, @Body() dto: ConnectKeyDto) {
    return this.prospecting.connectScrapingdog(this.actor(user), dto.key);
  }

  @Post('settings/test')
  test(@CurrentUser('organizationId') orgId: string, @Body() dto: TestDto) {
    return this.prospecting.testConnection(orgId, dto?.provider ?? 'apollo');
  }

  @Post('preview')
  preview(@CurrentUser('organizationId') orgId: string, @Body() dto: PreviewDto) {
    return this.prospecting.preview(orgId, dto.filters, dto.maxPeople);
  }

  // ── AI research (target profile + companies) ──
  @Post('research/draft')
  draftTarget(@CurrentUser('organizationId') orgId: string, @Body() dto: DraftDto) {
    return this.research.draftTarget(orgId, dto.goal);
  }

  @Post('research/lists')
  createResearch(@CurrentUser() user: any, @Body() dto: ResearchListDto) {
    return this.research.createList(this.actor(user), { ...dto });
  }

  @Patch('lists/:id/brief')
  updateBrief(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BriefDto) {
    return this.research.updateBrief(orgId, id, dto.brief);
  }

  @Get('lists/:id/companies')
  companies(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('status') status?: string,
    @Query('minFit') minFit?: string,
  ) {
    return this.research.companies(orgId, id, { status, minFit: minFit ? Number(minFit) : undefined });
  }

  /** R2: decision makers and the purchase team at the approved companies. */
  @Post('lists/:id/find-people')
  findPeople(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.research.findPeople(orgId, id);
  }

  /** R4: the AI writes a personal first line for each contact (from what research found). */
  @Post('lists/:id/write-openers')
  writeOpeners(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.research.writeOpeners(orgId, id);
  }

  @Patch('people/:pid/opener')
  updateOpener(@CurrentUser('organizationId') orgId: string, @Param('pid', ParseUUIDPipe) pid: string, @Body() dto: OpenerDto) {
    return this.prospecting.updateOpener(orgId, pid, dto.opener);
  }

  @Post('lists/:id/companies/review')
  review(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDto) {
    return this.research.review(orgId, id, dto.ids, dto.status);
  }

  @Get('lists')
  lists(@CurrentUser('organizationId') orgId: string) {
    return this.prospecting.lists(orgId);
  }

  @Post('lists')
  create(@CurrentUser() user: any, @Body() dto: CreateListDto) {
    return this.prospecting.createList(this.actor(user), { ...dto });
  }

  @Get('lists/:id')
  get(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.prospecting.getList(orgId, id);
  }

  @Get('lists/:id/people')
  people(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('stage') stage?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.prospecting.people(orgId, id, {
      stage,
      q,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('lists/:id/start')
  start(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.prospecting.start(orgId, id);
  }

  /** LinkedIn lists: find emails for free (company website + name pattern). */
  @Post('lists/:id/find-emails')
  findEmails(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.prospecting.findEmails(orgId, id);
  }

  /** Any list: check the unchecked emails with the org's email checker (ZeroBounce or Hunter). */
  @Post('lists/:id/check-emails')
  checkEmails(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.prospecting.checkEmails(orgId, id);
  }

  @Post('lists/:id/pause')
  pause(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.prospecting.pause(orgId, id);
  }

  @Delete('lists/:id')
  remove(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.prospecting.remove(orgId, id);
  }

  @Post('lists/:id/linkedin')
  linkedin(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LinkedinDto) {
    return this.prospecting.sendToLinkedin(this.actor(user), id, dto.ids);
  }

  @Get('lists/:id/export')
  export(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('all') all?: string,
  ) {
    return this.prospecting.exportCsv(orgId, id, all !== '1' && all !== 'true');
  }
}
