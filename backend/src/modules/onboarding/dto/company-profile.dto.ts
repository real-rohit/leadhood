import { IsOptional, IsString } from 'class-validator';

export class CompanyProfileDto {
  @IsOptional()
  @IsString()
  companyName?: string;

  @IsOptional()
  @IsString()
  timezone?: string;
}
