import {
  IsString,
  IsNumber,
  IsBoolean,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

export class CreateCustomIntentDto {
  @IsString()
  intentName!: string;

  @IsString()
  description!: string;

  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  scoreWeight?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateCustomIntentDto {
  @IsString()
  @IsOptional()
  intentName?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  scoreWeight?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
