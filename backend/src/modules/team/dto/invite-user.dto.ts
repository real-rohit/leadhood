import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { membershipRoleEnum } from '../../../core/database/schema/organization_memberships.js';

type MembershipRole = (typeof membershipRoleEnum.enumValues)[number];

/** Invite by email OR by phone number (the link goes to their WhatsApp). One of them is needed. */
export class InviteUserDto {
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address' })
  email?: string;

  /** WhatsApp number with country code (10 digits = India). */
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  /** The person's name (shown in the WhatsApp invite and on the join page). */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsEnum(membershipRoleEnum.enumValues)
  @IsNotEmpty()
  role!: MembershipRole;
}
