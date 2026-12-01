import { IsString, IsOptional, IsUUID, IsBoolean } from 'class-validator';

export class AgentFeedbackDto {
  @IsOptional()
  @IsUUID()
  agentId?: string;

  @IsOptional()
  @IsString()
  stageId?: string;

  @IsOptional()
  @IsUUID()
  reassignToUserId?: string;

  @IsOptional()
  @IsString()
  aiContext?: string;

  @IsOptional()
  @IsBoolean()
  resumeAi?: boolean;
}
