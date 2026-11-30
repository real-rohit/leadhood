import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class UpdateSubscriptionDto {
  @IsOptional()
  @IsString()
  @IsIn(['trial', 'starter', 'growth', 'business', 'custom'])
  plan?: 'trial' | 'starter' | 'growth' | 'business' | 'custom';

  @IsOptional()
  @IsString()
  @IsIn(['trial', 'active', 'expired', 'suspended', 'pending_payment'])
  status?: 'trial' | 'active' | 'expired' | 'suspended' | 'pending_payment';

  /** Extend / restart trial this many days from now. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  trialDays?: number;

  @IsOptional()
  @IsString()
  notes?: string;
}
