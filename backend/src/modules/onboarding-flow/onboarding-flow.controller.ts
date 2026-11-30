import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { OnboardingFlowService } from './onboarding-flow.service.js';

type Req = { user: { id: string; isSuperAdmin?: boolean } };
const sa = (req: Req) => req.user.isSuperAdmin === true;
const vid = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : null;
const int = (v: unknown) =>
  v != null && v !== '' && Number.isInteger(Number(v)) ? Number(v) : null;

function viewerOf(req: any) {
  return {
    organizationId: req.organizationId ?? req.user?.organizationId,
    userId: req.user?.userId ?? req.user?.id,
    role: req.membership?.role ?? req.user?.role ?? 'agent',
  };
}

/** Every member: the onboarding UI pieces (welcome screens, checklist, tour) of their workspace's flow. */
@Controller('onboarding-flow')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class OnboardingFlowController {
  constructor(private readonly flows: OnboardingFlowService) {}

  @Get('ui')
  ui(@Req() req: any, @Query('lang') lang?: string) {
    return this.flows.uiForMember(
      viewerOf(req),
      typeof lang === 'string' ? lang.slice(0, 20) : 'english',
    );
  }

  @Post('ui/welcome-seen')
  welcomeSeen(@Req() req: any) {
    return this.flows.markWelcomeSeen(viewerOf(req));
  }
}

/**
 * Super Admin: Veda's onboarding flow (same rules as the MCP tools get / update / preview /
 * publish / restore_onboarding_flow…). `variantId` (query or body) picks a variant.
 */
@Controller('admin/onboarding-flow')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class OnboardingFlowAdminController {
  constructor(private readonly flows: OnboardingFlowService) {}

  @Get()
  get(@Req() req: Req, @Query('variantId') variantId?: string) {
    return this.flows.get(req.user.id, sa(req), vid(variantId));
  }

  @Get('versions/:version')
  version(
    @Req() req: Req,
    @Param('version', ParseIntPipe) version: number,
    @Query('variantId') variantId?: string,
  ) {
    return this.flows.getVersion(req.user.id, version, sa(req), vid(variantId));
  }

  @Put('draft')
  saveDraft(
    @Req() req: Req,
    @Body() body: { flow?: unknown; variantId?: string },
  ) {
    return this.flows.saveDraft(
      req.user.id,
      body?.flow,
      sa(req),
      vid(body?.variantId),
    );
  }

  @Delete('draft')
  discardDraft(@Req() req: Req, @Query('variantId') variantId?: string) {
    return this.flows.discardDraft(req.user.id, sa(req), vid(variantId));
  }

  @Post('publish')
  publish(
    @Req() req: Req,
    @Body() body: { note?: string; flow?: unknown; variantId?: string },
  ) {
    return this.flows.publish(
      req.user.id,
      { note: body?.note, flow: body?.flow },
      sa(req),
      vid(body?.variantId),
    );
  }

  @Post('restore')
  restore(
    @Req() req: Req,
    @Body() body: { version?: number; publish?: boolean; variantId?: string },
  ) {
    return this.flows.restore(
      req.user.id,
      Number(body?.version),
      body?.publish === true,
      sa(req),
      vid(body?.variantId),
    );
  }

  @Post('preview')
  preview(
    @Req() req: Req,
    @Headers('x-organization-id') orgId: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    // Admin calls go without the org header: the console sends the workspace that pays the test reply.
    const org = vid(body?.organizationId) ?? vid(orgId);
    return this.flows.preview(req.user.id, org, body ?? {}, sa(req));
  }

  @Post('variants')
  saveVariant(@Req() req: Req, @Body() body: Record<string, unknown>) {
    return this.flows.saveVariant(req.user.id, body ?? {}, sa(req));
  }

  @Delete('variants/:id')
  deleteVariant(@Req() req: Req, @Param('id') id: string) {
    return this.flows.deleteVariant(req.user.id, id, sa(req));
  }

  @Post('experiments')
  saveExperiment(@Req() req: Req, @Body() body: Record<string, unknown>) {
    return this.flows.saveExperiment(req.user.id, body ?? {}, sa(req));
  }

  @Delete('experiments/:id')
  deleteExperiment(@Req() req: Req, @Param('id') id: string) {
    return this.flows.deleteExperiment(req.user.id, id, sa(req));
  }

  @Get('analytics')
  analytics(
    @Req() req: Req,
    @Query('variantId') variantId?: string,
    @Query('version') version?: string,
    @Query('since') since?: string,
  ) {
    return this.flows.analytics(
      req.user.id,
      { variantId: vid(variantId), version: int(version), since: vid(since) },
      sa(req),
    );
  }

  @Get('export')
  exportJson(
    @Req() req: Req,
    @Query('variantId') variantId?: string,
    @Query('version') version?: string,
    @Query('all') all?: string,
  ) {
    return this.flows.exportJson(
      req.user.id,
      { variantId: vid(variantId), version: int(version), all: all === 'true' },
      sa(req),
    );
  }

  @Post('import')
  importJson(
    @Req() req: Req,
    @Body()
    body: {
      json?: unknown;
      variantId?: string;
      publish?: boolean;
      note?: string;
    },
  ) {
    return this.flows.importJson(
      req.user.id,
      {
        json: body?.json,
        variantId: vid(body?.variantId),
        publish: body?.publish === true,
        note: body?.note,
      },
      sa(req),
    );
  }

  @Get('organizations/:orgId')
  forOrganization(@Req() req: Req, @Param('orgId') orgId: string) {
    return this.flows.forOrganization(req.user.id, orgId, sa(req));
  }
}
