import { IsArray, IsBoolean, IsEmail, IsObject, IsOptional, IsString, IsUUID, MinLength, ValidateIf } from 'class-validator';

export class UpdateMemberDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  whatsappNumber?: string;

  /** The member's other WhatsApp numbers (office SIM, second phone): they say who a sender is; messages still go to whatsappNumber. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  extraWhatsappNumbers?: string[];

  @IsOptional()
  @IsBoolean()
  isDefaultEscalationAgent?: boolean;

  @IsOptional()
  @IsBoolean()
  isSourcingAgent?: boolean;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsArray()
  @IsString({ each: true })
  allowedNavSections?: string[] | null;

  /** Agent → manager, manager → admin. Null clears the parent. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  reportsToUserId?: string | null;

  /** Owner-only: let this agent's phone past the device-health gate. */
  @IsOptional()
  @IsBoolean()
  skipDeviceHealthGate?: boolean;

  /**
   * Owner/admin only, for managers and agents: extra upload rights.
   * Allowed values: manage_products, manage_marketing. [] removes both.
   */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  grantedPermissions?: string[];

  /** Owner-only: whether this admin can see unassigned leads. */
  @IsOptional()
  @IsBoolean()
  canSeeUnassigned?: boolean;

  /**
   * Owner/admin: what the mobile app does for this member
   * (shared/policies/member-app-config.ts): captureCalls, canChangeCallSync,
   * dailyTarget, onboardingTour, landingPage. A null value goes back to the
   * default; keys left out stay as they are.
   */
  @IsOptional()
  @IsObject()
  app?: Record<string, boolean | string | null>;

  /** Owner/admin: Task Engine language for this member; null = org default. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  workLanguage?: string | null;

  /** Job title in this org ("Sales executive"); null or "" removes it. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  designation?: string | null;
}

/**
 * PATCH /organizations/members/me — a member's own AI Agent switches:
 * aiAgentSounds, aiAgentMotion (full | less | off), aiAgentVoice,
 * aiAgentQuiet ({ kind: { until } | null }, at most 7 days ahead) and aiAgentSkipPrepUntil.
 */
export class UpdateMyAppSettingsDto {
  @IsObject()
  app!: Record<string, unknown>;
}
