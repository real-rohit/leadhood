import { IsBoolean, IsEmail, IsOptional } from 'class-validator';

export class MergeMembersDto {
  /** The duplicate login whose data moves (deactivated once in no org). */
  @IsEmail()
  fromEmail!: string;

  /** The login the person keeps. */
  @IsEmail()
  intoEmail!: string;

  /** Preview only: counts what would move, changes nothing. */
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}
