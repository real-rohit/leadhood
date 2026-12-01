import { IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

export class UpdateLabelsDto {
  @IsArray()
  @IsString({ each: true })
  labels!: string[];
}

export class UpdateQuickNotesDto {
  @IsArray()
  @IsString({ each: true })
  notes!: string[];
}

export class UpdatePausedReplyIgnoreWordsDto {
  /** The new list. Ignored when reset is true. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  words?: string[];

  /** Go back to the built-in default list. */
  @IsOptional()
  @IsBoolean()
  reset?: boolean;

  /** A bare "ok" / "ji" opens a task only when our last message asked a question. */
  @IsOptional()
  @IsBoolean()
  ackTaskOnlyAfterQuestion?: boolean;
}
