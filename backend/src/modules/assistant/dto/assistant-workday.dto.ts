import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { CALL_OUTCOMES, type CallOutcome } from '../assistant.types.js';

/** POST /assistant/power-hour/start */
export class PowerHourStartDto {
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(120)
  minutes?: number;
}

/** POST /assistant/power-hour/:id/call */
export class PowerHourCallDto {
  @IsUUID()
  leadId!: string;

  @IsIn([...CALL_OUTCOMES])
  outcome!: CallOutcome;
}

/** POST /assistant/power-hour/:id/skip */
export class PowerHourSkipDto {
  @IsUUID()
  leadId!: string;
}

/** GET /assistant/coaching?week=2026-W45 (default: last full week) */
export class CoachingQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-W\d{2}$/)
  week?: string;
}

/** POST /assistant/coaching/share — the member shares one week with their manager. */
export class CoachingShareDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-W\d{2}$/)
  week?: string;
}
