import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { EPISODE_SETTING_LIMITS } from '../contracts.js';

const L = EPISODE_SETTING_LIMITS;

export class EpisodeSettingsDto {
  @IsOptional() @IsBoolean() builderEnabled?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.builderHour[0])
  @Max(L.builderHour[1])
  builderHour?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.maxEpisodesPerNight[0])
  @Max(L.maxEpisodesPerNight[1])
  maxEpisodesPerNight?: number;
  @IsOptional() @IsBoolean() quietPrepEnabled?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.quietMinutes[0])
  @Max(L.quietMinutes[1])
  quietMinutes?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.prepExpiryHours[0])
  @Max(L.prepExpiryHours[1])
  prepExpiryHours?: number;
  @IsOptional() @IsBoolean() morningListEnabled?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.morningHour[0])
  @Max(L.morningHour[1])
  morningHour?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.minSample[0])
  @Max(L.minSample[1])
  minSample?: number;
}

export class EpisodeBuildDto {
  @IsOptional() @IsISO8601() since?: string;
  @IsOptional() @IsISO8601() until?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  maxEpisodes?: number;
}

export class MorningMarkDto {
  @IsIn(['open', 'done', 'dismissed']) status!: 'open' | 'done' | 'dismissed';
}
