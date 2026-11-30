import {
  IsNotEmpty,
  IsISO8601,
  IsOptional,
  IsInt,
  Min,
  Max,
  IsIn,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class AgentSummaryDto {
  @IsNotEmpty({ message: 'from date is required' })
  @IsISO8601({}, { message: 'from date must be a valid ISO8601 date string' })
  from!: string;

  @IsNotEmpty({ message: 'to date is required' })
  @IsISO8601({}, { message: 'to date must be a valid ISO8601 date string' })
  to!: string;

  @IsOptional()
  agentId?: string;
}

export class AgentActivityDto {
  @IsNotEmpty({ message: 'from date is required' })
  @IsISO8601({}, { message: 'from date must be a valid ISO8601 date string' })
  from!: string;

  @IsNotEmpty({ message: 'to date is required' })
  @IsISO8601({}, { message: 'to date must be a valid ISO8601 date string' })
  to!: string;

  @IsOptional()
  agentId?: string;

  @IsOptional()
  @IsIn(['auto', 'hourly', 'daily', 'weekly', 'monthly'])
  granularity?: string;

  /** gte30 | gte60 | gte120 | gte300 — filters call KPIs + heatmap calls row */
  @IsOptional()
  @IsIn(['gte30', 'gte60', 'gte120', 'gte300'])
  durationBucket?: string;
}

export class AgentLogsDto {
  @IsNotEmpty({ message: 'from date is required' })
  @IsISO8601({}, { message: 'from date must be a valid ISO8601 date string' })
  from!: string;

  @IsNotEmpty({ message: 'to date is required' })
  @IsISO8601({}, { message: 'to date must be a valid ISO8601 date string' })
  to!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page must be an integer' })
  @Min(1, { message: 'page must be at least 1' })
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit must be an integer' })
  @Min(1, { message: 'limit must be at least 1' })
  @Max(100, { message: 'limit cannot exceed 100' })
  limit?: number = 25;

  @IsOptional()
  eventType?: string;
}

export class CallsSummaryDto {
  @IsNotEmpty({ message: 'from date is required' })
  @IsISO8601({}, { message: 'from date must be a valid ISO8601 date string' })
  from!: string;

  @IsNotEmpty({ message: 'to date is required' })
  @IsISO8601({}, { message: 'to date must be a valid ISO8601 date string' })
  to!: string;

  @IsOptional()
  agentId?: string;

  /** gte30 | gte60 | gte120 | gte300 — filters heatmap + KPIs */
  @IsOptional()
  durationBucket?: string;
}

export class CallsListDto {
  @IsNotEmpty({ message: 'from date is required' })
  @IsISO8601({}, { message: 'from date must be a valid ISO8601 date string' })
  from!: string;

  @IsNotEmpty({ message: 'to date is required' })
  @IsISO8601({}, { message: 'to date must be a valid ISO8601 date string' })
  to!: string;

  @IsOptional()
  agentId?: string;

  @IsOptional()
  @IsUUID()
  leadId?: string;

  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page must be an integer' })
  @Min(1, { message: 'page must be at least 1' })
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit must be an integer' })
  @Min(1, { message: 'limit must be at least 1' })
  @Max(100, { message: 'limit cannot exceed 100' })
  limit?: number = 25;

  /** 'true' | 'false' — filter to recordings with / without audio */
  @IsOptional()
  hasRecording?: string;

  /** Name or phone (e.g. 7357265770) */
  @IsOptional()
  search?: string;

  /** gte30 | gte60 | gte120 | gte300 */
  @IsOptional()
  durationBucket?: string;

  /** incoming | outgoing | missed | declined | unknown */
  @IsOptional()
  @IsIn(['incoming', 'outgoing', 'missed', 'declined', 'unknown'])
  direction?: string;

  /** 'true' | 'false' — CRM vs unmatched number */
  @IsOptional()
  isCrm?: string;

  /** 'true' | 'false' — talk time ≥ 5s on an in/out dial */
  @IsOptional()
  connected?: string;

  /** 'true' — phones that appear only once in this range */
  @IsOptional()
  unique?: string;
}

/** Paginated Team Pulse drill-down lists (stages, photos, tags, …). */
export class PulseListDto {
  @IsNotEmpty({ message: 'from date is required' })
  @IsISO8601({}, { message: 'from date must be a valid ISO8601 date string' })
  from!: string;

  @IsNotEmpty({ message: 'to date is required' })
  @IsISO8601({}, { message: 'to date must be a valid ISO8601 date string' })
  to!: string;

  @IsOptional()
  agentId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page must be an integer' })
  @Min(1, { message: 'page must be at least 1' })
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit must be an integer' })
  @Min(1, { message: 'limit must be at least 1' })
  @Max(100, { message: 'limit cannot exceed 100' })
  limit?: number = 40;

  @IsOptional()
  search?: string;
}

export class ActivityDetailsDto {
  @IsNotEmpty({ message: 'from date is required' })
  @IsISO8601({}, { message: 'from date must be a valid ISO8601 date string' })
  from!: string;

  @IsNotEmpty({ message: 'to date is required' })
  @IsISO8601({}, { message: 'to date must be a valid ISO8601 date string' })
  to!: string;

  @IsNotEmpty({ message: 'metric is required' })
  metric!: string;

  @IsOptional()
  agentId?: string;

  @IsOptional()
  bucket?: string;

  @IsOptional()
  @IsIn(['auto', 'hourly', 'daily', 'weekly', 'monthly'])
  granularity?: string;

  @IsOptional()
  hour?: string;

  @IsOptional()
  day?: string;

  /** gte30 | gte60 | gte120 | gte300 — same buckets as Calls dashboard */
  @IsOptional()
  @IsIn(['gte30', 'gte60', 'gte120', 'gte300'])
  durationBucket?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page must be an integer' })
  @Min(1, { message: 'page must be at least 1' })
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit must be an integer' })
  @Min(1, { message: 'limit must be at least 1' })
  @Max(100, { message: 'limit cannot exceed 100' })
  limit?: number = 40;
}

/** Mobile metadata sync for CRM + non-CRM phone call events. */
export class UpsertPhoneCallEventDto {
  @IsNotEmpty({ message: 'sourceFingerprint is required' })
  sourceFingerprint!: string;

  @IsOptional()
  phone?: string;

  @IsOptional()
  @IsIn(['incoming', 'outgoing', 'missed', 'declined', 'unknown'])
  direction?: string;

  @IsOptional()
  isCrm?: boolean;

  @IsOptional()
  leadId?: string;

  @IsOptional()
  conversationId?: string;

  @IsOptional()
  @IsISO8601({}, { message: 'calledAt must be a valid ISO8601 date string' })
  calledAt?: string;

  @IsOptional()
  @IsISO8601({}, { message: 'startedAt must be a valid ISO8601 date string' })
  startedAt?: string;

  @IsOptional()
  @IsISO8601({}, { message: 'endedAt must be a valid ISO8601 date string' })
  endedAt?: string;

  @IsOptional()
  @Type(() => Number)
  durationSeconds?: number;

  @IsOptional()
  fileName?: string;

  @IsOptional()
  hasRecording?: boolean;

  @IsOptional()
  activityId?: string;

  @IsOptional()
  noteId?: string;

  /** recording (default) or call_log spine row. */
  @IsOptional()
  @IsIn(['recording', 'call_log'])
  source?: string;

  @IsOptional()
  @IsIn([
    'attached',
    'number_not_detected',
    'number_not_in_crm',
    'lead_closed',
    'phone_mismatch',
    'duplicate_file',
    'no_file_in_folder',
    'outside_watched_folder',
    'connected',
    'not_connected',
    'timestamp_suspect',
  ])
  reasonCode?: string;

  @IsOptional()
  @IsIn(['found', 'pending', 'uploading', 'failed', 'not_found'])
  recordingStatus?: string;

  @IsOptional()
  fileFingerprint?: string;

  @IsOptional()
  @IsIn([
    'recording_not_attached',
    'wrong_match',
    'no_recording_on_phone',
    'duplicate',
  ])
  agentReason?: string;

  @IsOptional()
  correctedLeadId?: string;

  @IsOptional()
  correctedPhone?: string;

  /** CallLog rows: the hangup ("live") fingerprint of the same call. */
  @IsOptional()
  @IsString()
  @MaxLength(256)
  liveFingerprint?: string;
}

/** Batch metadata sync of the phone call log (no audio). */
export class UpsertCallJournalDto {
  @IsArray()
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => UpsertPhoneCallEventDto)
  rows!: UpsertPhoneCallEventDto[];
}

/** Agent flag on a call-log spine row. */
export class ReportCallJournalDto {
  @IsNotEmpty()
  sourceFingerprint!: string;

  @IsIn([
    'recording_not_attached',
    'wrong_match',
    'no_recording_on_phone',
    'duplicate',
  ])
  agentReason!: string;

  @IsOptional()
  correctedLeadId?: string;

  @IsOptional()
  correctedPhone?: string;

  /** Agent's own words, shown to the owner in the reports queue. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reportNote?: string;
}

/** Owner / manager view of agent-reported call problems. */
export class CallReportsQueryDto {
  @IsOptional()
  @IsIn(['open', 'resolved', 'dismissed', 'all'])
  status?: 'open' | 'resolved' | 'dismissed' | 'all';

  @IsOptional()
  agentId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(300)
  limit?: number;
}

/** Close or reopen an agent report. */
export class ResolveCallReportDto {
  @IsIn(['resolved', 'dismissed', 'open'])
  status!: 'resolved' | 'dismissed' | 'open';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  resolutionNote?: string;
}
