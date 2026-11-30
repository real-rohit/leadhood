import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class ReviewEnquiryDto {
  @IsIn(['map_catalog', 'request_sourcing', 'reject'])
  decision!: 'map_catalog' | 'request_sourcing' | 'reject';

  /** Required when decision=map_catalog */
  @ValidateIf((o: ReviewEnquiryDto) => o.decision === 'map_catalog')
  @IsUUID()
  productId?: string;

  /** Optional note when decision=reject */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  rejectionReason?: string | null;
}
