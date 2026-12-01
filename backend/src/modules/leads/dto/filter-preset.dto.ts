import {
  IsString,
  MinLength,
  MaxLength,
  IsOptional,
  IsBoolean,
  IsObject,
} from 'class-validator';

export class CreateFilterPresetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @IsObject()
  filterSpec!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  isShared?: boolean;
}
