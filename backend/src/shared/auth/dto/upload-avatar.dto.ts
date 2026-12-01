import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UploadAvatarDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fileName!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  mimeType!: string;

  @IsString()
  @IsNotEmpty()
  base64Data!: string;
}
