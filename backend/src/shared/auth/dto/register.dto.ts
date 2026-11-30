import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';
import { APP_LANGUAGES, type AppLanguage } from '../../i18n/app-languages.js';

export class RegisterDto {
  @IsEmail({}, { message: 'Please provide a valid email address' })
  email!: string;

  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  password!: string;

  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  name!: string;

  @IsString()
  @IsNotEmpty({ message: 'Organization name is required' })
  organizationName!: string;

  /**
   * Owner's WhatsApp number with country code (10 digits = India). Required, checked in
   * AuthService.register: only app builds from before 31 Oct 2026 (no field on their form)
   * may leave it out.
   */
  @IsOptional()
  @IsString()
  whatsappNumber?: string;

  /** Plan picked on the website pricing section (shown first on the plan screen). */
  @IsOptional()
  @IsIn(['starter', 'growth', 'business'])
  plan?: 'starter' | 'growth' | 'business';

  /**
   * Language picked on the website before signing up. Becomes the owner's language
   * and the org default (everyone reads it until they pick their own).
   */
  @IsOptional()
  @IsIn([...APP_LANGUAGES])
  language?: AppLanguage;
}

/** Digits with country code; a bare 10-digit number is taken as Indian. Null when not a phone. */
export function normalizeSignupPhone(raw: string | null | undefined): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}
