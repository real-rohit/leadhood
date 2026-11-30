import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { FACT_TOPICS, MEMORY_BLOCK_LABELS, MEMORY_MODES, MEMORY_SCOPE_KINDS, MEMORY_TYPES } from '../contracts.js';
import { BUYER_MIND_FIELDS } from '../customer-file/customer-file.contracts.js';

export class MemorySettingsDto {
  @IsOptional() @IsIn(MEMORY_MODES as unknown as string[]) mode?: (typeof MEMORY_MODES)[number];
  @IsOptional() @IsObject() surfaces?: Record<string, boolean>;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) retentionDays?: number;
  @IsOptional() @IsBoolean() reflect?: boolean;
  @IsOptional() @IsBoolean() customerFile?: boolean;
}

export class MemoryScopeDto {
  @IsOptional() @IsIn(MEMORY_SCOPE_KINDS as unknown as string[]) scopeKind?: string;
  @IsOptional() @IsString() scopeId?: string;
}

export class AddMemoryFactDto extends MemoryScopeDto {
  @IsString() @MaxLength(400) text!: string;
  @IsOptional() @IsIn(MEMORY_TYPES as unknown as string[]) memType?: string;
  @IsOptional() @IsString() @MaxLength(80) slotKey?: string;
  @IsOptional() @IsBoolean() pinned?: boolean;
}

export class EditMemoryFactDto {
  @IsOptional() @IsString() @MaxLength(400) text?: string;
  @IsOptional() @IsBoolean() pinned?: boolean;
}

export class ForgetMemoryDto extends MemoryScopeDto {
  @IsOptional() @IsString() @MaxLength(200) text?: string;
}

export class MemoryBlockDto extends MemoryScopeDto {
  @IsIn(MEMORY_BLOCK_LABELS as unknown as string[]) label!: string;
  @IsString() @MaxLength(1500) text!: string;
}

// ── Customer file (chat brain v3 P5) ──

export class CorrectCustomerFactDto {
  @IsIn(['edit', 'confirm', 'wrong']) action!: 'edit' | 'confirm' | 'wrong';
  @IsOptional() @IsString() @MaxLength(400) text?: string;
  @IsOptional() @IsIn(FACT_TOPICS as unknown as string[]) topic?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() reviewAt?: string | null;
}

export class AddCustomerFactDto {
  @IsString() @MaxLength(400) text!: string;
  @IsOptional() @IsIn(FACT_TOPICS as unknown as string[]) topic?: string;
  @IsOptional() @IsString() @MaxLength(80) slotKey?: string;
}

export class CorrectBuyerMindDto {
  @IsIn(BUYER_MIND_FIELDS as unknown as string[]) field!: string;
  @IsIn(['confirm', 'wrong']) verdict!: 'confirm' | 'wrong';
  @IsOptional() @IsString() @MaxLength(160) value?: string;
}

export class ImportBusinessFactsDto {
  /** The seed file content: { facts: [...] } or an array of { key, value }. */
  @IsObject() file!: Record<string, unknown>;
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsOptional() @IsBoolean() includeUnchecked?: boolean;
}
