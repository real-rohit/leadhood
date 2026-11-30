import {
  Matches,
  ArrayMaxSize,
  IsArray,
  IsUUID,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  IsBoolean,
  ValidateIf,
} from 'class-validator';
import { VASTU_FLOORS } from '../vastu-plan-read.js';
import { VASTU_IMAGE_KINDS } from '../vastu.util.js';

export class CreateVastuProjectDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @IsIn(['have', 'build'])
  flow!: 'have' | 'build';

  @IsObject()
  @IsOptional()
  state?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  summary?: Record<string, unknown>;

  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  lat?: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  lng?: number;
}

export class UpdateVastuProjectDto {
  /** The version this edit started from; a newer row on the server gives 409. */
  @IsInt()
  @Min(1)
  version!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  @IsOptional()
  name?: string;

  @IsIn(['draft', 'final'])
  @IsOptional()
  status?: 'draft' | 'final';

  @IsIn(['have', 'build'])
  @IsOptional()
  flow?: 'have' | 'build';

  @IsObject()
  @IsOptional()
  state?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  summary?: Record<string, unknown>;

  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  lat?: number | null;

  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  lng?: number | null;
}

export class UploadVastuImageDto {
  @IsIn([...VASTU_IMAGE_KINDS])
  kind!: (typeof VASTU_IMAGE_KINDS)[number];

  /** Floor number for kind=floor (0 = ground). */
  @IsInt()
  @Min(0)
  @Max(20)
  @IsOptional()
  index?: number;

  @IsString()
  @IsNotEmpty()
  imageBase64!: string;
}

export class ReadVastuPlanDto {
  @IsString()
  @IsNotEmpty()
  imageBase64!: string;

  @IsIn([...VASTU_FLOORS])
  @IsOptional()
  floor?: (typeof VASTU_FLOORS)[number];

  /** Second pass on a high-resolution crop of one floor. */
  @IsBoolean()
  @IsOptional()
  zoomed?: boolean;
}

export class ReadVastuObjectDto {
  @IsString()
  @IsNotEmpty()
  imageBase64!: string;
}

export class MakeVastuTexturesDto {
  @IsUUID()
  projectId!: string;

  @IsString()
  @IsNotEmpty()
  imageBase64!: string;

  /** Material names from the rebuilt object (at most 3 are made). */
  @IsArray()
  @ArrayMaxSize(4)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  materials!: string[];

  /** Main colour (#rrggbb) of each material, same order; a hint for the retry. */
  @IsArray()
  @ArrayMaxSize(4)
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, { each: true })
  colors?: string[];
}

export class UpdateVastuSettingsDto {
  /** Gemini model for plan reading; null = the organization's photo reading model. */
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  aiModel!: string | null;
}

export class MakeVastuRenderDto {
  @IsUUID()
  projectId!: string;

  /** Screenshot of the 3D view (JPEG / PNG base64). */
  @IsString()
  @IsNotEmpty()
  imageBase64!: string;

  /** What is in the view: room, finishes, furniture (helps the image model keep the materials). */
  @IsString()
  @IsOptional()
  @MaxLength(800)
  notes?: string;

  /** Daylight or evening lighting. */
  @IsIn(['day', 'evening'])
  @IsOptional()
  light?: 'day' | 'evening';
}

export class MakeVastuRoomStoneDto {
  /** Photo of the customer's own room (JPEG / PNG base64). */
  @IsString()
  @IsNotEmpty()
  imageBase64!: string;

  /** The stone to lay: its seamless texture (JPEG / PNG base64). */
  @IsString()
  @IsNotEmpty()
  swatchBase64!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  stoneName!: string;

  @IsIn(['floor', 'wall', 'counter'])
  surface!: 'floor' | 'wall' | 'counter';

  /** Polished (marble / granite) or matt / honed. */
  @IsIn(['polished', 'matt'])
  @IsOptional()
  finish?: 'polished' | 'matt';
}

export class ReadVastuSurroundingsDto {
  /** North-up satellite square around the plot (JPEG / PNG base64). */
  @IsString()
  @IsNotEmpty()
  imageBase64!: string;

  /** Width (= height) of that square on the ground, metres. */
  @IsNumber()
  @Min(40)
  @Max(1000)
  metres!: number;
}


/** One turn of the Vastu AI agent: the chat so far (user / assistant / tool messages) and the live project summary. */
export class VastuAgentDto {
  @IsArray()
  @ArrayMaxSize(80)
  messages!: unknown[];

  @IsString()
  @MaxLength(24000)
  context!: string;
}
