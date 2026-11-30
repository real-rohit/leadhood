import {
  Body,
  ForbiddenException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteFormsService } from './site-forms.service.js';
import { SiteLandingService } from './site-landing.service.js';
import { SiteDomainService } from './site-domain.service.js';
import {
  AddSiteDomainDto,
  GenerateLandingDto,
  LandingPageDto,
  SiteDomainPageDto,
  SiteFormDto,
  SiteFormSubmitDto,
} from './dto/site.dto.js';

const num = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** Website forms, landing pages and extra domains (workstream D). manage_marketing; owner/admin publish and delete. */
@Controller('sites/me')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteFormsController {
  constructor(
    private readonly forms: SiteFormsService,
    private readonly landing: SiteLandingService,
    private readonly domains: SiteDomainService,
  ) {}

  // ---- forms
  @Get('forms')
  list(@CurrentUser('organizationId') orgId: string, @Query('days') days?: string) {
    return this.forms.list(orgId, num(days) ?? 30);
  }

  @Post('forms')
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: SiteFormDto,
  ) {
    return this.forms.create(orgId, userId, dto);
  }

  @Get('forms/:id')
  get(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.forms.get(orgId, id);
  }

  @Patch('forms/:id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SiteFormDto,
  ) {
    return this.forms.update(orgId, id, dto);
  }

  @Delete('forms/:id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.forms.remove(orgId, id, role);
  }

  @Get('conversion')
  conversion(@CurrentUser('organizationId') orgId: string, @Query('days') days?: string) {
    return this.forms.conversion(orgId, num(days) ?? 30);
  }

  // ---- landing pages
  @Get('landing-pages')
  landingList(@CurrentUser('organizationId') orgId: string) {
    return this.landing.list(orgId);
  }

  @Post('landing-pages')
  landingCreate(@CurrentUser('organizationId') orgId: string, @Body() dto: LandingPageDto) {
    return this.landing.create(orgId, dto);
  }

  @Post('landing-pages/generate')
  landingGenerate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateLandingDto,
  ) {
    return this.landing.generate(orgId, userId, dto);
  }

  @Get('landing-pages/:id')
  landingGet(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.landing.get(orgId, id);
  }

  @Patch('landing-pages/:id')
  landingUpdate(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LandingPageDto,
  ) {
    return this.landing.update(orgId, id, dto);
  }

  @Post('landing-pages/:id/publish')
  landingPublish(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.landing.publish(orgId, id, { userId, role });
  }

  @Post('landing-pages/:id/unpublish')
  landingUnpublish(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.landing.unpublish(orgId, id, { userId, role });
  }

  @Delete('landing-pages/:id')
  landingRemove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.landing.remove(orgId, id, { userId, role });
  }

  // ---- more domains
  @Get('domains')
  domainList(@CurrentUser('organizationId') orgId: string) {
    return this.domains.listDomains(orgId);
  }

  @Post('domains')
  domainAdd(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() dto: AddSiteDomainDto,
  ) {
    return this.domains.addDomain(orgId, dto.domain, role, dto.pageId || null);
  }

  @Post('domains/:id/check')
  domainCheck(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.domains.checkDomain(orgId, id);
  }

  @Patch('domains/:id')
  domainPage(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SiteDomainPageDto,
  ) {
    return this.domains.setDomainPage(orgId, id, dto.pageId || null, role);
  }

  @Delete('domains/:id')
  domainRemove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.domains.removeDomain(orgId, id, role);
  }
}

/**
 * Form submissions: every member who works leads opens them; owner, admin and managers see all,
 * other members the submissions of their own leads.
 */
@Controller('sites/me/submissions')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class SiteSubmissionsController {
  constructor(private readonly forms: SiteFormsService) {}

  /** Conversion per form and page, for the roles that see every submission. */
  @Get('conversion')
  conversion(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Query('days') days?: string,
  ) {
    if (!['owner', 'admin', 'super_admin', 'manager'].includes(role))
      throw new ForbiddenException('Only the owner, an admin or a manager sees the conversion numbers');
    return this.forms.conversion(orgId, num(days) ?? 30);
  }

  @Get()
  list(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('formId') formId?: string,
    @Query('pageId') pageId?: string,
    @Query('days') days?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
    return this.forms.submissions(
      orgId,
      { userId, role },
      { formId: uuid(formId), pageId: uuid(pageId), days: num(days), limit: num(limit), offset: num(offset) },
    );
  }
}

/** Visitor IP behind the reverse proxy (first X-Forwarded-For hop), for rate limits only. */
function clientIp(req: FastifyRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return first || req.ip || 'unknown';
}

/** Unauthenticated: a visitor sends a website form. */
@Controller('public/sites')
export class PublicSiteFormsController {
  constructor(private readonly forms: SiteFormsService) {}

  @Post(':subdomain/forms/:formId/submit')
  @HttpCode(201)
  submit(
    @Param('subdomain') subdomain: string,
    @Param('formId', ParseUUIDPipe) formId: string,
    @Body() dto: SiteFormSubmitDto,
    @Req() req: FastifyRequest,
  ) {
    const ua = req.headers['user-agent'];
    const host = req.headers['x-site-host'] || req.headers.origin;
    return this.forms.submit(subdomain, formId, dto, {
      ip: clientIp(req),
      userAgent: typeof ua === 'string' ? ua : undefined,
      host: typeof host === 'string' ? host.replace(/^https?:\/\//, '') : undefined,
    });
  }
}
