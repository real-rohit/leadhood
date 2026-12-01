import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateNoteDto {
  @IsString()
  @IsNotEmpty()
  content!: string;

  /** Optional attachment URL (legacy / public). Prefer storageKey when available. */
  @IsOptional()
  @IsString()
  mediaUrl?: string;

  @IsOptional()
  @IsString()
  storageKey?: string;

  /** image | video | audio | document | voice */
  @IsOptional()
  @IsString()
  mediaType?: string;

  @IsOptional()
  @IsString()
  fileName?: string;
}
