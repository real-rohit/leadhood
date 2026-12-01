import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Create a lead from a non-CRM phone call (Calls tab / Calls page). */
export class CreateLeadFromCallDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;
}
