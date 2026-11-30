import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import {
  DraftFromMissesDto,
  ReviewDto,
  SaveAliasDto,
  SaveEntryDto,
  SaveFitRuleDto,
  TestPhraseDto,
} from './catalog-knowledge.dto.js';
import { CatalogKnowledgeLookupService } from './catalog-knowledge-lookup.service.js';
import { CatalogKnowledgeRefreshService } from './catalog-knowledge-refresh.service.js';
import {
  CatalogKnowledgeService,
  type CatalogKnowledgeActor,
} from './catalog-knowledge.service.js';

function actor(req: any): CatalogKnowledgeActor {
  return {
    userId: req?.user?.id ?? null,
    role: String(req?.membership?.role || req?.user?.role || ''),
    grantedPermissions: req?.membership?.permissions ?? [],
    via: 'web',
  };
}

/**
 * "What we do not stock and what customers call things" (package D2). Reading needs READ_PRODUCTS;
 * drafting and editing MANAGE_PRODUCTS; approving / rejecting owner or admin (checked in the
 * service, shared with the MCP tools).
 */
@Controller('catalog-knowledge')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.READ_PRODUCTS)
export class CatalogKnowledgeController {
  constructor(
    private readonly knowledge: CatalogKnowledgeService,
    private readonly lookup: CatalogKnowledgeLookupService,
    private readonly refresh: CatalogKnowledgeRefreshService,
  ) {}

  @Get()
  list(
    @Request() req: any,
    @Query('kind') kind?: string,
    @Query('status') status?: string,
  ) {
    return this.knowledge.list(req.organizationId, actor(req), {
      kind,
      status,
    });
  }

  @Get('summary')
  summary(@Request() req: any) {
    return this.knowledge.summary(req.organizationId, actor(req));
  }

  @Get('products')
  products(@Request() req: any, @Query('q') q?: string) {
    return this.knowledge.searchProducts(
      req.organizationId,
      actor(req),
      q || '',
    );
  }

  @Get('history/:kind/:id')
  history(
    @Request() req: any,
    @Param('kind') kind: string,
    @Param('id') id: string,
  ) {
    return this.knowledge.history(req.organizationId, actor(req), kind, id);
  }

  @Post('test')
  async test(@Request() req: any, @Body() dto: TestPhraseDto) {
    this.knowledge.assertCanRead(actor(req));
    return this.lookup.lookup(req.organizationId, dto.phrase, {
      includeDrafts: dto.includeDrafts === true,
    });
  }

  @Post('entries')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  createEntry(@Request() req: any, @Body() dto: SaveEntryDto) {
    return this.knowledge.createEntry(req.organizationId, actor(req), dto);
  }

  @Patch('entries/:id')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  updateEntry(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: SaveEntryDto,
  ) {
    return this.knowledge.updateEntry(req.organizationId, actor(req), id, dto);
  }

  @Post('aliases')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  createAlias(@Request() req: any, @Body() dto: SaveAliasDto) {
    return this.knowledge.createAlias(req.organizationId, actor(req), dto);
  }

  @Patch('aliases/:id')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  updateAlias(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: SaveAliasDto,
  ) {
    return this.knowledge.updateAlias(req.organizationId, actor(req), id, dto);
  }

  @Post('fit-rules')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  createFitRule(@Request() req: any, @Body() dto: SaveFitRuleDto) {
    return this.knowledge.createFitRule(req.organizationId, actor(req), dto);
  }

  @Patch('fit-rules/:id')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  updateFitRule(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: SaveFitRuleDto,
  ) {
    return this.knowledge.updateFitRule(
      req.organizationId,
      actor(req),
      id,
      dto,
    );
  }

  @Post('review')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  review(@Request() req: any, @Body() dto: ReviewDto) {
    return this.knowledge.review(
      req.organizationId,
      actor(req),
      dto.kind,
      dto.id,
      dto.decision,
    );
  }

  @Delete(':kind/:id')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  remove(
    @Request() req: any,
    @Param('kind') kind: string,
    @Param('id') id: string,
  ) {
    return this.knowledge.remove(req.organizationId, actor(req), kind, id);
  }

  @Post('draft-from-misses')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  draftFromMisses(@Request() req: any, @Body() dto: DraftFromMissesDto) {
    return this.refresh.draftFromMisses(req.organizationId, actor(req), {
      days: dto.days,
    });
  }
}
