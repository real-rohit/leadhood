import { IsNotEmpty, IsString } from 'class-validator';

export class MagicLoginDto {
  @IsString()
  @IsNotEmpty()
  token!: string;
}
