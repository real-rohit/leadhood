import {
  IsString,
  IsOptional,
  IsNumber,
  IsObject,
  IsUUID,
  Min,
  Max,
  IsBoolean,
} from 'class-validator';

export class CreatePricingRuleDto {
  @IsUUID()
  @IsOptional()
  productId?: string;

  @IsString()
  ruleType!: string;

  @IsObject()
  condition!: Record<string, any>;

  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(100)
  discountPercentage?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  discountAmount?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  minimumPrice?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdatePricingRuleDto extends CreatePricingRuleDto {}
