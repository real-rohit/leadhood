import { SetMetadata } from '@nestjs/common';
import { membershipRoleEnum } from '../../../core/database/schema/organization_memberships';

export type UserRole = (typeof membershipRoleEnum.enumValues)[number];

export const REQUIRE_ROLE_KEY = 'require_role';
export const RequireRole = (...roles: UserRole[]) =>
  SetMetadata(REQUIRE_ROLE_KEY, roles);
