import { IsObject } from 'class-validator';

/** PATCH /leads/:id/fields — Lead Fields key → value (empty / null clears the field). */
export class UpdateLeadFieldsDto {
  @IsObject()
  values!: Record<string, unknown>;
}
