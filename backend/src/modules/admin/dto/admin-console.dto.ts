import { IsEmail, IsIn } from 'class-validator';

const ROLES = ['owner', 'admin', 'manager', 'agent'] as const;

export class AdminAddMemberDto {
  /** An existing login; it joins the org with this role. */
  @IsEmail()
  email!: string;

  @IsIn(ROLES)
  role!: (typeof ROLES)[number];
}

export class AdminChangeRoleDto {
  @IsIn(ROLES)
  role!: (typeof ROLES)[number];
}

export class AdminUserStatusDto {
  @IsIn(['active', 'suspended'])
  status!: 'active' | 'suspended';
}
