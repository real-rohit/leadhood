import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/** Owner edit of a stone variety's profile (shared by all its lots). */
export class UpdateVarietyProfileDto {
  @IsString()
  @MaxLength(400)
  description!: string;

  @IsArray()
  @ArrayMaxSize(15)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags!: string[];
}

/** Hide (or un-hide) a name on the "asked for but not in catalog" report. */
export class IgnoreMissingDemandDto {
  @IsString()
  @MaxLength(200)
  nameKey!: string;

  @IsOptional()
  @IsBoolean()
  ignored?: boolean;
}
