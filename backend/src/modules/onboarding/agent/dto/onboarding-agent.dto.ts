import { Type } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class OnboardingAgentActionDto {
  @IsIn(['goto_step', 'confirm', 'cancel', 'undo', 'skip'])
  type!: 'goto_step' | 'confirm' | 'cancel' | 'undo' | 'skip';

  @IsOptional() @IsString() @MaxLength(64) step?: string;

  @IsOptional() @IsUUID() changeId?: string;
}

/** CONTRACT: POST /api/onboarding/agent/turn. */
export class OnboardingAgentTurnDto {
  @IsOptional() @IsString() @MaxLength(2000) text?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => OnboardingAgentActionDto)
  action?: OnboardingAgentActionDto;

  @IsOptional() @IsIn(['web', 'app']) channel?: 'web' | 'app';
}
