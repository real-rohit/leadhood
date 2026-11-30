import { IsOptional, IsString } from 'class-validator';

export class ResumeAiDto {
  @IsOptional()
  @IsString()
  hint?: string;

  @IsOptional()
  force?: boolean;
}
