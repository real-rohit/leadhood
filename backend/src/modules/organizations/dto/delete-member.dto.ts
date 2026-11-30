import { IsIn } from 'class-validator';

export const DELETE_MODES = ['soft', 'hard'] as const;
export type DeleteMemberMode = (typeof DELETE_MODES)[number];

export class DeleteMemberDto {
  @IsIn(DELETE_MODES, {
    message: 'mode must be soft or hard',
  })
  mode!: DeleteMemberMode;
}
