import {
  Controller,
  Get,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../auth/rbac/permissions.decorator.js';
import { Permission } from '../auth/rbac/permissions.js';
import { LatencySampler } from './latency-sampler.service.js';

@Controller('ops/api-latency')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_SETTINGS)
export class LatencyController {
  constructor(private readonly sampler: LatencySampler) {}

  @Get()
  snapshot() {
    return this.sampler.snapshot();
  }
}
