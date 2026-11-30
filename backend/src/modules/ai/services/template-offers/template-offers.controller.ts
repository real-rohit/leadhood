import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../../core/auth/rbac/permissions.js';
import {
  TemplateOffersService,
  type TemplateOfferInput,
} from './template-offers.service.js';

/** Template offers CRUD (§10ak) — same guards/permission as the other AI configuration endpoints. */
@Controller('ai/template-offers')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class TemplateOffersController {
  constructor(private readonly offers: TemplateOffersService) {}

  @Get()
  list(@Request() req: any) {
    return this.offers.list(req.organizationId);
  }

  @Post()
  create(@Request() req: any, @Body() body: TemplateOfferInput) {
    if (
      !body?.templateName?.trim() ||
      !body?.title?.trim() ||
      !body?.brief?.trim()
    ) {
      throw new BadRequestException(
        'templateName, title and brief are required',
      );
    }
    return this.offers.create(req.organizationId, body);
  }

  @Patch(':id')
  update(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: Partial<TemplateOfferInput>,
  ) {
    for (const k of ['templateName', 'title', 'brief'] as const) {
      if (body?.[k] !== undefined && !String(body[k]).trim()) {
        throw new BadRequestException(`${k} cannot be empty`);
      }
    }
    return this.offers.update(req.organizationId, id, body);
  }

  @Delete(':id')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.offers.remove(req.organizationId, id);
  }
}
