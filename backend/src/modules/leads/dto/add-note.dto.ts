import { IsString, IsNotEmpty } from 'class-validator';

export class AddNoteDto {
  @IsString()
  @IsNotEmpty({ message: 'Note content cannot be empty' })
  content!: string;
}
