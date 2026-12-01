import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, Max, Min, ValidateIf } from 'class-validator';

/** PUT /ai/settings/segment-classification — only the fields sent change; null threshold = provider default. */
export class SegmentClassificationSettingsDto {
  @IsOptional()
  @IsIn(['auto', 'review'])
  mode?: 'auto' | 'review';

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsNumber()
  @Min(0.3)
  @Max(0.99)
  autoApplyThreshold?: number | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsNumber()
  @Min(0.3)
  @Max(0.99)
  provisionalThreshold?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0.05)
  @Max(0.3)
  switchMargin?: number;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(20)
  recheckEveryMessages?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  firstMessages?: number;

  @IsOptional()
  @IsBoolean()
  requireEvidence?: boolean;
}
