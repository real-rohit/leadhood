import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SetupTopicDto {
  @IsString()
  @MaxLength(60)
  topic!: string;
  @IsString()
  @MaxLength(160)
  title!: string;
  @IsString()
  @MaxLength(4000)
  body!: string;
}

export class SetupEditDto {
  @IsOptional()
  @IsString()
  @MaxLength(12000)
  briefing?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => SetupTopicDto)
  handbook?: SetupTopicDto[];
}

export class SetupGoLiveDto {
  @IsString()
  @IsIn(['shadow', 'live'])
  mode!: 'shadow' | 'live';
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  rolloutPercent!: number;
  @IsOptional()
  @IsBoolean()
  replace?: boolean;
}

export class SetupPlatformDto {
  @IsOptional()
  @IsBoolean()
  autoDraft?: boolean;
  @IsOptional()
  @IsBoolean()
  autoGoLive?: boolean;
  @IsOptional()
  @IsString()
  @IsIn(['shadow', 'live'])
  autoGoLiveMode?: 'shadow' | 'live';
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  autoGoLivePercent?: number;
}
