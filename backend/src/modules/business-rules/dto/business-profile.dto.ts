import { IsIn, IsString, IsOptional, MaxLength, MinLength } from 'class-validator';

export class UpsertBusinessProfileDto {
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  companyName!: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  industry?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  targetAudience?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  toneOfVoice?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  agentIdentityName?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  agentPersona?: string;

  @IsString()
  @IsOptional()
  @MaxLength(4000)
  advancedPrompt?: string;

  /** What the AI is for: sales (default) or support (helps people, never sells). */
  @IsOptional()
  @IsIn(['sales', 'support'])
  aiPurpose?: 'sales' | 'support';
}
