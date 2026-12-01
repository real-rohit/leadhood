import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const ANSWER_MODES = [
  'do_not_have',
  'do_not_have_offer_substitute',
  'can_source',
];
const TARGET_KINDS = ['product', 'variety', 'category', 'not_stocked'];
const FORMS = ['spelling', 'hinglish', 'sound_alike', 'trade_name', 'other'];
const VERDICTS = ['suits', 'suits_with_care', 'not_suited'];

export class SaveEntryDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(600) whatItIs?: string | null;
  @IsOptional() @IsIn(ANSWER_MODES) answerMode?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  substituteProductIds?: string[];
  @IsOptional() @IsString() @MaxLength(300) substituteDescription?:
    string | null;
  @IsOptional() @IsString() @MaxLength(400) difference?: string | null;
}

export class SaveAliasDto {
  @IsOptional() @IsString() @MaxLength(120) alias?: string;
  @IsOptional() @IsIn(TARGET_KINDS) targetKind?: string;
  @IsOptional() @IsUUID() targetProductId?: string | null;
  @IsOptional() @IsString() @MaxLength(160) targetVarietyKey?: string | null;
  @IsOptional() @IsString() @MaxLength(160) targetVarietyName?: string | null;
  @IsOptional() @IsUUID() targetCategoryId?: string | null;
  @IsOptional() @IsUUID() targetEntryId?: string | null;
  @IsOptional() @IsIn(FORMS) form?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string | null;
}

export class SaveFitRuleDto {
  @IsOptional() @IsString() @MaxLength(120) productKind?: string;
  @IsOptional() @IsUUID() categoryId?: string | null;
  @IsOptional() @IsString() @MaxLength(120) useCase?: string;
  @IsOptional() @IsIn(VERDICTS) verdict?: string;
  @IsOptional() @IsString() @MaxLength(120) thicknessNote?: string | null;
  @IsOptional() @IsString() @MaxLength(600) notes?: string | null;
}

export class ReviewDto {
  @IsIn(['entry', 'alias', 'fit_rule']) kind!: string;
  @IsUUID() id!: string;
  @IsIn(['approve', 'reject', 'draft']) decision!: string;
}

export class TestPhraseDto {
  @IsString() @MaxLength(600) phrase!: string;
  @IsOptional() @IsBoolean() includeDrafts?: boolean;
}

export class DraftFromMissesDto {
  @IsOptional() @IsInt() @Min(1) @Max(365) days?: number;
}
