import { IsUUID, IsOptional } from 'class-validator';

export class AssignLeadDto {
  @IsUUID(undefined, { message: 'User ID must be a valid UUID' })
  @IsOptional()
  userId?: string | null;
}
