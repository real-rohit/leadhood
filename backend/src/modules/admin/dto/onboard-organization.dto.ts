import {
  IsEmail,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';

export class OnboardOrganizationDto {
  @IsString()
  @IsNotEmpty()
  organizationName!: string;

  @IsString()
  @IsNotEmpty()
  ownerName!: string;

  @IsEmail()
  @IsNotEmpty()
  ownerEmail!: string;

  /** Required for a new owner; ignored when the email already has a login. */
  @IsOptional()
  @IsString()
  @MinLength(6, { message: 'Password must be at least 6 characters long' })
  ownerPassword?: string;

  @ValidateIf(
    (dto: OnboardOrganizationDto) => !dto.plan || dto.plan === 'trial',
  )
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  trialDays?: number;

  @IsOptional()
  @IsString()
  @IsIn(['trial', 'starter', 'growth', 'business', 'custom'])
  plan?: 'trial' | 'starter' | 'growth' | 'business' | 'custom';

  /** business (default) or colony: picks the module preset, AI and default pages. */
  @IsOptional()
  @IsIn(['business', 'colony'])
  workspaceType?: 'business' | 'colony';

  /** No trial: the workspace stays locked until the owner pays for a plan online. */
  @IsOptional()
  @IsBoolean()
  awaitingPayment?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;
}
