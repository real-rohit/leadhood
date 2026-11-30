import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import {
  NegotiationPolicyDto,
  NegotiationPreviewDto,
  SetPolicyDto,
} from './dto/policy.dto.js';
import { previewFromPolicy } from './negotiation-preview.util.js';
import { policyPromptSummary } from './policy-resolve.util.js';
import {
  assertCanReadPolicies,
  PolicyService,
  type PolicyActor,
} from './policy.service.js';

/**
 * Policy store (chat brain v3 P3): Settings → AI → Negotiation → "Sales limits". Org from the session only;
 * owner / admin change, managers read (same rules as MCP: mcp-policy.executor.ts).
 */
@Controller('policy')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class PolicyController {
  constructor(private readonly policies: PolicyService) {}

  private actor(req: any): PolicyActor {
    const v = dashboardViewerFromReq(req);
    return {
      organizationId: v.organizationId,
      userId: v.userId ?? null,
      role: v.role,
      via: 'web',
    };
  }

  @Get()
  async overview(@Req() req: any) {
    const a = this.actor(req);
    const [list, effective] = await Promise.all([
      this.policies.list(a.organizationId, a.role),
      this.policies.effective(a.organizationId),
    ]);
    return {
      policies: list,
      effective,
      promptSummary: policyPromptSummary(effective),
    };
  }

  /** "Which limit applies?" for one product (and customer type), from the same resolver as the gate. */
  @Get('explain')
  explain(
    @Req() req: any,
    @Query('productId') productId?: string,
    @Query('customerType') customerType?: string,
    @Query('productFamily') productFamily?: string,
  ) {
    const a = this.actor(req);
    return this.policies.explain(a.organizationId, a.role, {
      productId: productId?.trim() || null,
      productFamily: productFamily?.trim() || null,
      customerType: customerType?.trim() || null,
    });
  }

  @Get(':id/versions')
  history(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    const a = this.actor(req);
    return this.policies.history(a.organizationId, a.role, id);
  }

  @Put('negotiation')
  async saveNegotiation(@Req() req: any, @Body() dto: NegotiationPolicyDto) {
    const { scope, ...rest } = stripUnsetDtoFields(dto);
    const saved = await this.policies.saveNegotiation(
      this.actor(req),
      rest,
      scope ?? null,
    );
    return { saved, ...(await this.overview(req)) };
  }

  @Put()
  async set(@Req() req: any, @Body() dto: SetPolicyDto) {
    const d = stripUnsetDtoFields(dto);
    return this.policies.set(
      this.actor(req),
      d.kind,
      d.value,
      d.scope ?? null,
      d.note ?? null,
    );
  }

  @Post(':id/deactivate')
  deactivate(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.policies.deactivate(this.actor(req), id);
  }

  @Post('import-legacy')
  importLegacy(@Req() req: any) {
    return this.policies.importLegacy(this.actor(req));
  }

  @Post('preview')
  async preview(@Req() req: any, @Body() dto: NegotiationPreviewDto) {
    const a = this.actor(req);
    assertCanReadPolicies(a.role);
    const eff = await this.policies.effective(a.organizationId);
    return previewFromPolicy(eff.values, stripUnsetDtoFields(dto));
  }
}
