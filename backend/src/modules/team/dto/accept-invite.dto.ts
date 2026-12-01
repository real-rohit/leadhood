import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class AcceptInviteDto {
  @IsString()
  @IsNotEmpty()
  token!: string;

  /** Required for a new login; an existing login keeps its name. */
  @IsOptional()
  @IsString()
  name?: string;

  /** New login: the password to create (8+). Existing login: its current password. */
  @IsString()
  @IsNotEmpty()
  password!: string;
}
