import {
  IsString,
  IsEnum,
  IsOptional,
  IsNumber,
  IsUUID,
  IsArray,
  IsObject,
  IsIn,
} from 'class-validator';
import { LEAD_SOURCES, type LeadSource } from '../utils/lead-source.util.js';

export class CreateLeadDto {
  @IsString()
  name!: string;

  @IsString()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsString()
  @IsOptional()
  company?: string;

  @IsNumber()
  @IsOptional()
  value?: number;

  @IsEnum(['low', 'medium', 'high', 'urgent'], {
    message: 'Priority must be low, medium, high, or urgent',
  })
  @IsOptional()
  priority?: 'low' | 'medium' | 'high' | 'urgent';

  @IsUUID()
  @IsOptional()
  stageId?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsUUID()
  @IsOptional()
  conversationId?: string;

  @IsUUID()
  @IsOptional()
  assignedUserId?: string;

  @IsUUID()
  @IsOptional()
  segmentId?: string;

  /** Where the lead came from; defaults to 'manual' for leads created here. */
  @IsIn(LEAD_SOURCES)
  @IsOptional()
  source?: LeadSource;

  @IsObject()
  @IsOptional()
  customerData?: Record<string, any>;

  @IsObject()
  @IsOptional()
  industryData?: Record<string, any>;

  @IsObject()
  @IsOptional()
  aiMemory?: Record<string, any>;

  /** Lead Fields key → value (AI Orchestration → Lead Fields), saved as agent-confirmed facts. */
  @IsObject()
  @IsOptional()
  fields?: Record<string, unknown>;
}
