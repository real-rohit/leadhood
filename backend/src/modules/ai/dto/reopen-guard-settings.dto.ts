import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

/** PUT /ai/settings/reopen-guard — only the fields sent change; a list set to null goes back to its default. */
export class ReopenGuardSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsArray()
  @IsString({ each: true })
  greetingWords?: string[] | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsArray()
  @IsString({ each: true })
  requirementWords?: string[] | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  greetingSenderMinHolds?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  greetingSenderWindowDays?: number;
}
