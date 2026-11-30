import {
  IsString,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  IsArray,
} from 'class-validator';

export class CreateBattlecardDto {
  @IsString()
  @IsNotEmpty()
  competitorName!: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  strengths?: string[];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  differentiators?: string[];

  @IsBoolean()
  @IsOptional()
  approved?: boolean;
}

export class UpdateBattlecardDto {
  @IsString()
  @IsOptional()
  competitorName?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  strengths?: string[];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  differentiators?: string[];

  @IsBoolean()
  @IsOptional()
  approved?: boolean;
}
