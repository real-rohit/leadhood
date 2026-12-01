import { IsString, IsNotEmpty, IsOptional } from 'class-validator';

export class SimulateMessageDto {
  @IsString()
  @IsNotEmpty()
  customerPhone!: string;

  @IsString()
  @IsNotEmpty()
  content!: string;

  @IsString()
  @IsOptional()
  customerName?: string;
}
