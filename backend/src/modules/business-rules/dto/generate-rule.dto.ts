import { IsString, IsNotEmpty, IsOptional, IsEnum } from 'class-validator';

export class GenerateRuleDto {
  @IsEnum([
    'profile',
    'qualification',
    'pricing',
    'escalation',
    'review',
    'project',
    'faq',
    'playbook',
    'behavioral',
    'intent',
    'followup',
  ])
  @IsNotEmpty()
  type!:
    | 'profile'
    | 'qualification'
    | 'pricing'
    | 'escalation'
    | 'review'
    | 'project'
    | 'faq'
    | 'playbook'
    | 'behavioral'
    | 'intent'
    | 'followup';

  @IsString()
  @IsNotEmpty()
  prompt!: string;

  @IsOptional()
  existingContent?: any;
}
