import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PAIR_CHOICES } from '../brain-v3-pairs.util.js';

export class BrainV3PairVoteDto {
  @IsString()
  @IsIn(PAIR_CHOICES)
  choice!: string;
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class BrainV3SandboxDraftDto {
  @IsUUID()
  conversationId!: string;
}
