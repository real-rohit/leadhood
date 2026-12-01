import {
  IsOptional,
  IsNumber,
  IsBoolean,
  Min,
  Max,
  IsString,
} from 'class-validator';

export class UpsertNegotiationRuleDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  maxDiscountPercent?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  autoApprovalDiscountPercent?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  approvalRequiredAmount?: number;

  @IsOptional()
  @IsBoolean()
  allowCustomPricing?: boolean;

  @IsOptional()
  @IsBoolean()
  allowProductSubstitution?: boolean;

  @IsOptional()
  @IsBoolean()
  allowPaymentPlanNegotiation?: boolean;
}
