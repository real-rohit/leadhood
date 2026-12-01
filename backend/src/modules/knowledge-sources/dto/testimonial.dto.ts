import { IsString, IsNotEmpty, IsBoolean, IsOptional } from 'class-validator';

export class CreateTestimonialDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsString()
  @IsNotEmpty()
  content!: string;

  @IsBoolean()
  @IsOptional()
  approved?: boolean;
}

export class UpdateTestimonialDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  content?: string;

  @IsBoolean()
  @IsOptional()
  approved?: boolean;
}
