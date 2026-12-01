import { IsString, IsNotEmpty, IsBoolean, IsOptional } from 'class-validator';

export class CreateCaseStudyDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsString()
  @IsNotEmpty()
  summary!: string;

  @IsBoolean()
  @IsOptional()
  approved?: boolean;
}

export class UpdateCaseStudyDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  summary?: string;

  @IsBoolean()
  @IsOptional()
  approved?: boolean;
}
