import { IsNotEmpty, IsString, MinLength } from 'class-validator';

export class LoginDto {
  /** Email, username@ventaiq mailbox, or a phone number (logins made from a phone invite). */
  @IsString()
  @IsNotEmpty({ message: 'Enter your email or phone number' })
  email!: string;

  @IsString()
  @MinLength(1, { message: 'Password is required' })
  password!: string;
}
