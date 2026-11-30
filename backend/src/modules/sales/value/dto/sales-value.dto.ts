import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Min,
} from 'class-validator';
import { SALES_VALUE_DIGESTS } from '../contracts.js';

export class SalesValueSettingsDto {
  @IsOptional() @IsBoolean() estimateMissing?: boolean;
  @IsOptional() @IsBoolean() askInGroup?: boolean;
  @IsOptional() @IsIn(SALES_VALUE_DIGESTS) digest?: 'off' | 'daily' | 'weekly';
  @IsOptional() @IsBoolean() digestToSalesperson?: boolean;
  @IsOptional() @IsBoolean() digestToOwner?: boolean;
  /** null = no reporting currency. */
  @IsOptional() @Matches(/^[A-Z]{3}$/) reportingCurrency?: string | null;
  /** Add / update by currency: { USD: 84.2 } = 1 USD is 84.2 of the reporting currency. */
  @IsOptional() @IsObject() fxRates?: Record<string, number>;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  fxRatesRemove?: string[];
}

export class ConfirmSaleValueDto {
  /** Empty = confirm the estimate as it is. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) value?: number | null;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  /** Where the tap came from (web / mobile). */
  @IsOptional() @IsIn(['web', 'mobile']) via?: 'web' | 'mobile';
}

export class EstimateSaleValueDto {
  @IsOptional() @IsBoolean() dryRun?: boolean;
}
