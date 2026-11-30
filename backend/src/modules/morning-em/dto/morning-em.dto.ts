import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class MorningEmAnswerDto {
  /** Which step the answer belongs to, e.g. "why.connected", "mistake.1", "training.2". */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  key!: string;

  @IsString()
  @MaxLength(600)
  question!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  answer!: string;
}

export class MorningEmCompleteDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2000)
  calls!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2000)
  tasks!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  visits!: number;

  /** How many times the member entered a calls plan under the minimum before this one. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  lowAttempts?: number;

  /** Answers to the owner's own plan questions: { questionId: number }. */
  @IsOptional()
  @IsObject()
  extra?: Record<string, number>;
}

export class MorningEmSettingsDto {
  /** { enabled?, minCalls?, officeStart?, officeEnd?, userIds? } — only the fields sent change. */
  @IsObject()
  patch!: Record<string, unknown>;
}

export class MorningEmSkipDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  userId!: string;
}
