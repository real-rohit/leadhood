import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

const KINDS = ['rule', 'preference', 'customer', 'promise', 'habit', 'other'] as const;

export class MemoryAddDto {
  @IsString()
  @MaxLength(240)
  text!: string;

  @IsOptional()
  @IsIn(KINDS as unknown as string[])
  kind?: string;

  @IsOptional()
  @IsUUID()
  leadId?: string;
}

export class MemoryPatchDto {
  @IsOptional()
  @IsString()
  @MaxLength(240)
  text?: string;

  @IsOptional()
  @IsIn(KINDS as unknown as string[])
  kind?: string;

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;
}

export class MemorySummaryDto {
  @IsString()
  @MaxLength(1200)
  text!: string;
}

export class ScheduleToggleDto {
  @IsBoolean()
  on!: boolean;

  /** For an agent's "Fewer like this" quiet: ISO datetime at most 7 days ahead. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  until?: string;
}

export class HistoryQueryDto {
  /** Comma-separated or repeated `kinds`. */
  @IsOptional()
  kinds?: string | string[];

  @IsOptional()
  @IsIn(['done', 'proposed', 'declined', 'failed', 'undone', 'sent'])
  outcome?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  to?: string;

  @IsOptional()
  @IsUUID()
  leadId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  cursor?: string;

  /** Query strings arrive as text; the controller parses it (1–200). */
  @IsOptional()
  @IsString()
  limit?: string;
}

export function historyKinds(raw: string | string[] | undefined): string[] | undefined {
  if (!raw) return undefined;
  const list = Array.isArray(raw) ? raw : String(raw).split(',');
  const clean = list.map((k) => k.trim()).filter(Boolean);
  return clean.length ? clean : undefined;
}
