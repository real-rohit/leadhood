import { IsIn, IsString, MinLength } from 'class-validator';

/** POST /leads/:id/field-conflicts/resolve — pick one side of a form/chat conflict (audit R7). */
export class ResolveFieldConflictDto {
  @IsString()
  @MinLength(1)
  key!: string;

  /** kept = the form / person value already saved, proposed = the other one, dismiss = just clear. */
  @IsIn(['kept', 'proposed', 'dismiss'])
  pick!: 'kept' | 'proposed' | 'dismiss';
}
