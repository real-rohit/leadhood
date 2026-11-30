import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { APP_LANGUAGES, type AppLanguage } from '../../i18n/app-languages.js';

export class WhatsAppOtpRequestDto {
  /** WhatsApp number with country code (a bare 10-digit number is taken as Indian). */
  @IsString()
  @MaxLength(32)
  phone!: string;
}

export class WhatsAppOtpVerifyDto {
  @IsString()
  @MaxLength(32)
  phone!: string;

  @IsString()
  @Length(6, 12)
  code!: string;
}

/** Sign-up form after a right code for a number with no account. */
export class WhatsAppOtpRegisterDto {
  @IsString()
  @MaxLength(64)
  signupToken!: string;

  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(120)
  name!: string;

  @IsString()
  @IsNotEmpty({ message: 'Organization name is required' })
  @MaxLength(160)
  organizationName!: string;

  /** Optional: a real email for invoices and login by email later. */
  @IsOptional()
  @IsEmail({}, { message: 'Please provide a valid email address' })
  email?: string;

  @IsOptional()
  @IsIn(['starter', 'growth', 'business'])
  plan?: 'starter' | 'growth' | 'business';

  @IsOptional()
  @IsIn([...APP_LANGUAGES])
  language?: AppLanguage;
}
