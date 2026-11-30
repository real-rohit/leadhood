import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  GATE_METHODS,
  GATE_ROLES,
  MAX_SESSION_MINUTES,
  MIN_SESSION_MINUTES,
} from '../../shared/auth/super-admin-gate/gate-settings.util.js';

export class UnlockGateDto {
  @IsOptional()
  @Matches(/^\d{4}$/, { message: 'The PIN is 4 digits' })
  pin?: string;

  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'The code is 6 digits' })
  code?: string;

  /** Also open the Super Admin tools on this person's MCP (AI) connections for the same time. */
  @IsOptional()
  @IsBoolean()
  alsoMcp?: boolean;
}

export class UpdateGateSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(GATE_METHODS)
  method?: string;

  /** null = the Leadhood org (sales-funnel workspace). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  organizationId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(GATE_ROLES, { each: true })
  roles?: string[];

  @IsOptional()
  @IsInt()
  @Min(MIN_SESSION_MINUTES)
  @Max(MAX_SESSION_MINUTES)
  sessionMinutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  otpTemplateName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  otpTemplateLanguage?: string;
}

export class SetGatePinDto {
  @Matches(/^\d{4}$/, { message: 'The PIN must be exactly 4 digits' })
  pin!: string;
}

export class SetVerifiedPhoneDto {
  /** Empty = confirm the number on the person's profile; null = remove. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(32)
  phone?: string | null;
}
