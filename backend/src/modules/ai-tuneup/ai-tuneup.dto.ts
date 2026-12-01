import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class TuneupDecisionItemDto {
  @IsString()
  @MaxLength(120)
  id!: string;

  @IsString()
  @MaxLength(40)
  choiceKey!: string;
}

export class TuneupDecisionDto {
  @IsString()
  @MaxLength(40)
  choiceKey!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @ValidateNested({ each: true })
  @Type(() => TuneupDecisionItemDto)
  items?: TuneupDecisionItemDto[];
}

export class TuneupCompleteDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summary?: string;
}

export class TuneupSkipDto {
  @IsString()
  @MaxLength(500)
  reason!: string;
}

/** Every field optional: unset fields keep their saved value (definedOnly). */
export class TuneupSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7)
  weekday?: 1 | 2 | 3 | 4 | 5 | 6 | 7;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  hour?: number;

  /** 'owners_admins' or an explicit user-id list (replaces, never merges). */
  @IsOptional()
  recipients?: 'owners_admins' | string[];

  @IsOptional()
  @IsBoolean()
  whatsapp?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  notifierInstanceId?: string | null;

  @IsOptional()
  @IsBoolean()
  reminder?: boolean;

  /** ISO date (Monday) the 4-week rotation counts from; null resets it to the next run. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'anchorWeekStart must be a date (YYYY-MM-DD)' })
  anchorWeekStart?: string | null;
}
