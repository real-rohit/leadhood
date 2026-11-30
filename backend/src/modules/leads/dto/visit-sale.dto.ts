import { IsBoolean, IsNumber, IsOptional, IsPositive } from 'class-validator';

/** POST /leads/:id/mark-customer — sale amount recorded with the win (§10bs). */
export class MarkCustomerDto {
  @IsNumber()
  @IsPositive()
  @IsOptional()
  value?: number;

  /** S3: the person chose to mark the customer without an amount (asked, then skipped). */
  @IsBoolean()
  @IsOptional()
  valueSkipped?: boolean;
}
