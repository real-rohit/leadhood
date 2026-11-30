import { IsIn } from 'class-validator';

export const ASSIGNABLE_ROLES = ['owner', 'admin', 'manager', 'agent'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export class ChangeRoleDto {
  @IsIn(ASSIGNABLE_ROLES, {
    message: 'Role must be one of owner, admin, manager, agent',
  })
  role!: AssignableRole;
}
