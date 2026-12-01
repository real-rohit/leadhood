import { IsUUID, IsOptional } from 'class-validator';

export class AssignConversationDto {
  @IsUUID()
  @IsOptional()
  assignedUserId?: string;
}
