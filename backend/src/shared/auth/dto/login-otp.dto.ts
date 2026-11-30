import { IsString, Length, MaxLength } from 'class-validator';

export class RequestOtpDto {
  /** personal email or username@ventaiq.si */
  @IsString()
  @MaxLength(254)
  identifier!: string;
}

export class VerifyOtpDto {
  @IsString()
  @MaxLength(254)
  identifier!: string;

  @IsString()
  @Length(6, 12)
  code!: string;
}
