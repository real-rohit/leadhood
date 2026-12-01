import {
  IsString,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  MaxLength,
} from 'class-validator';

export class UpsertObjectionPlaybookDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  objectionType!: string;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  responseFramework?: string;

  @IsString()
  @IsOptional()
  goal?: string;

  @IsString()
  @IsNotEmpty()
  instructions!: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
