import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

/** One answer of the step-by-step sign-up questionnaire (question in English, answer as the owner gave it). */
export class SignupAnswerDto {
  @IsString() @IsNotEmpty() @MaxLength(80) key!: string;
  @IsString() @IsNotEmpty() @MaxLength(300) question!: string;
  @IsString() @MaxLength(4000) answer!: string;
}

/** A sign-up question left for later (question in English). */
export class SignupSkippedDto {
  @IsString() @IsNotEmpty() @MaxLength(80) key!: string;
  @IsString() @IsNotEmpty() @MaxLength(300) question!: string;
}

/** POST /onboarding/signup-brief: the "Leadhood - Your Business" questions every new sign-up answers first. */
export class SignupBriefDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsString() @IsNotEmpty() @MaxLength(255) companyName!: string;
  @IsOptional() @IsString() @MaxLength(300) website?: string;
  /** About / customers / problem may be empty only when listed in `skipped` ("Finish later"). */
  @IsOptional() @IsString() @MaxLength(4000) about?: string;
  @IsOptional() @IsString() @MaxLength(4000) customers?: string;
  @IsOptional() @IsString() @MaxLength(4000) problem?: string;
  /** Type of business picked in the questionnaire (English label, e.g. "Manufacturing / Factory"). */
  @IsOptional() @IsString() @MaxLength(120) industry?: string;
  /** Every other answer of the questionnaire (products, prices, FAQ, lead questions …). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => SignupAnswerDto)
  answers?: SignupAnswerDto[];
  /**
   * "What should Leadhood do for you?": the features picked (bot | leads | quotes | work | marketing) and
   * their setup answers. Cleaned by cleanFeatureAnswers (signup-features.util.ts); old clients send none.
   */
  @IsOptional()
  @IsObject()
  features?: Record<string, unknown>;
  /** Questions the owner left for later ("Finish later"): they become a checklist item and Veda asks them. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => SignupSkippedDto)
  skipped?: SignupSkippedDto[];
  /** The browser's time zone (e.g. "Asia/Kolkata"); saved only while the org has none. */
  @IsOptional() @IsString() @MaxLength(64) timezone?: string;
}
