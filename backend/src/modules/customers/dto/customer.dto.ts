import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CustomerQueryDto {
  @IsString()
  @IsOptional()
  @MaxLength(255)
  search?: string;

  @IsBoolean()
  @IsOptional()
  @Type(() => Boolean)
  hasOpenDeal?: boolean;

  @IsString()
  @IsOptional()
  from?: string;

  @IsString()
  @IsOptional()
  to?: string;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Type(() => Number)
  page?: number = 1;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit?: number = 20;
}

export class UpdateCustomerDto {
  @IsString()
  @IsOptional()
  @MaxLength(255)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  email?: string | null;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  company?: string | null;

  @IsString()
  @IsOptional()
  notes?: string | null;
}
