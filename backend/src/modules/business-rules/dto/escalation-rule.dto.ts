import { IsString, IsBoolean, IsOptional } from 'class-validator';

export class CreateEscalationRuleDto {
  @IsString()
  rule!: string;

  @IsString()
  @IsOptional()
  priority?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateEscalationRuleDto extends CreateEscalationRuleDto {}
