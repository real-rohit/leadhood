import { IsArray, ValidateNested, IsUUID, IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';

class LeadProductItem {
  @IsUUID(undefined, { message: 'Product ID must be a valid UUID' })
  productId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;
}

export class UpdateProductsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LeadProductItem)
  products!: LeadProductItem[];
}
