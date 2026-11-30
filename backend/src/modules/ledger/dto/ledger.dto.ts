import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { LEDGER_RETENTION_MAX, LEDGER_RETENTION_MIN } from '../contracts.js';

export class LedgerSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(LEDGER_RETENTION_MIN)
  @Max(LEDGER_RETENTION_MAX)
  retentionMonths?: number;
  @IsOptional() @IsBoolean() archiveEnabled?: boolean;
}
