import { IsIn, IsObject } from 'class-validator';

export class UpdateOrgModulesDto {
  /** Module key → true (on), false (off) or null (back to its default); checked against the registry. */
  @IsObject()
  modules!: Record<string, boolean | null>;
}

export class SetWorkspaceTypeDto {
  @IsIn(['business', 'colony'])
  workspaceType!: 'business' | 'colony';
}
