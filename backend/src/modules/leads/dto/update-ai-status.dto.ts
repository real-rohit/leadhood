import { IsEnum } from 'class-validator';

export class UpdateAiStatusDto {
  @IsEnum(['active', 'paused', 'paused_by_system', 'paused_by_human'])
  aiStatus!: 'active' | 'paused' | 'paused_by_system' | 'paused_by_human';
}
