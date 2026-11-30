import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

const toFlag = ({ value }: { value: unknown }) =>
  value === true || value === 'true'
    ? true
    : value === false || value === 'false'
      ? false
      : undefined;

/** PATCH /indiamart/buyleads/settings — MCP update_buylead_settings. Only sent fields change. */
export class UpdateBuyLeadSettingsDto {
  @IsOptional() @Transform(toFlag) @IsBoolean() enabled?: boolean;
  @IsOptional() @IsIn(['approve', 'auto']) mode?: 'approve' | 'auto';
  /** watch | approve | auto: the autopilot level (sets enabled and mode together). */
  @IsOptional() @IsIn(['watch', 'approve', 'auto']) level?:
    'watch' | 'approve' | 'auto';
  /** Buy only inside these hours (India time). */
  @IsOptional() @Transform(toFlag) @IsBoolean() hoursOn?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  hoursStart?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(24) hoursEnd?: number;
  /** What one IndiaMART credit costs (₹): ROI shows cost per lead and per win. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  creditPrice?: number;
  /** Credits per India week (0 = off); spread over the days left, never above dailyLimit. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  weeklyCreditBudget?: number;
  /** After a BuyLead is bought: a "Call buyer now" task, fill the lead from the card, suggest a first message. */
  @IsOptional() @Transform(toFlag) @IsBoolean() afterBuyCallTask?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(240)
  afterBuyCallMinutes?: number;
  @IsOptional() @Transform(toFlag) @IsBoolean() afterBuyFillLead?: boolean;
  @IsOptional() @Transform(toFlag) @IsBoolean() afterBuySuggestOpener?: boolean;
  /** Level 3: apply small, well-supported rule changes by itself (with Undo). */
  @IsOptional() @Transform(toFlag) @IsBoolean() selfTune?: boolean;
  /** The extension keeps a BuyLeads tab fresh by itself inside the hours. */
  @IsOptional() @Transform(toFlag) @IsBoolean() scheduleOn?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(240)
  scheduleEveryMin?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  dailyLimit?: number;
  @IsOptional() @IsString() @MaxLength(4000) rules?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  states?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  excludeStates?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  includeWords?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  excludeWords?: string[];
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minOrderValue?: number;
  @IsOptional() @Transform(toFlag) @IsBoolean() gstOnly?: boolean;
  @IsOptional() @Transform(toFlag) @IsBoolean() skipCatalogViews?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1440)
  maxAgeHours?: number;
}

/** One BuyLead card as the extension read it. */
export class BuyLeadCardDto {
  @IsString() @MaxLength(200) key!: string;
  @IsString() @MaxLength(300) title!: string;
  @IsOptional() @IsString() @MaxLength(200) category?: string;
  @IsOptional() @IsString() @MaxLength(120) city?: string;
  @IsOptional() @IsString() @MaxLength(120) state?: string;
  @IsOptional() @IsString() @MaxLength(60) postedAgo?: string;
  @IsOptional() @IsObject() details?: Record<string, string>;
  @IsOptional() @IsString() @MaxLength(60) memberSince?: string;
  @IsOptional() @Transform(toFlag) @IsBoolean() gstVerified?: boolean;
  @IsOptional() @IsString() @MaxLength(500) buys?: string;
  @IsOptional() @IsString() @MaxLength(200) engagement?: string;
  @IsOptional() @Transform(toFlag) @IsBoolean() catalogView?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  available?: string[];
}

/** POST /indiamart/buyleads/evaluate — MCP evaluate_buyleads. */
export class EvaluateBuyLeadsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => BuyLeadCardDto)
  cards!: BuyLeadCardDto[];
}

/** POST /indiamart/buyleads/reserve — MCP reserve_buylead_purchase. */
export class ReserveBuyLeadDto {
  @IsString() @MaxLength(200) key!: string;
  /**
   * Server-issued proof that a person pressed Buy (POST /mcp/capture/buylead-approval, Leadhood
   * Capture sign-in only). Without it the pick must be approved in Leadhood or bought automatically.
   */
  @IsOptional() @IsString() @MaxLength(200) approvalToken?: string;
  /** Ignored (extension 1.5.0 and older sent it; a client could set it). Kept so old calls validate. */
  @IsOptional() @Transform(toFlag) @IsBoolean() approvedByUser?: boolean;
}

/** POST /indiamart/buyleads/result — MCP record_buylead_purchase. */
export class BuyLeadResultDto {
  @IsString() @MaxLength(200) key!: string;
  @Transform(toFlag) @IsBoolean() bought!: boolean;
  /** What IndiaMART showed when it did not work (e.g. no credits left). */
  @IsOptional() @IsString() @MaxLength(500) message?: string;
}

/** GET /indiamart/buyleads/decisions — MCP list_buylead_decisions. */
export class BuyLeadDecisionQueryDto {
  @IsOptional() @IsIn(['buy', 'skip']) verdict?: 'buy' | 'skip';
  @IsOptional() @IsIn(['decided', 'buying', 'bought', 'failed']) status?:
    'decided' | 'buying' | 'bought' | 'failed';
  /** today (India time) | 7d | 30d | all — default 7d. */
  @IsOptional() @IsIn(['today', '7d', '30d', 'all']) period?:
    'today' | '7d' | '30d' | 'all';
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

/** POST /indiamart/buyleads/approve — MCP approve_buylead_picks. */
export class ApproveBuyLeadsDto {
  /** Card keys to approve (from list_buylead_queue). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  keys?: string[];
  /** true = every pick waiting for approval. */
  @IsOptional() @Transform(toFlag) @IsBoolean() all?: boolean;
  /** true = decline instead of approve (the pick becomes a skip). */
  @IsOptional() @Transform(toFlag) @IsBoolean() decline?: boolean;
}

/** POST /indiamart/buyleads/autopilot/pause */
export class PauseBuyLeadDto {
  /** Minutes to pause for; leave out to pause until a person resumes. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(7 * 24 * 60)
  minutes?: number;
}

/** POST /indiamart/buyleads/autopilot/propose — MCP propose_buylead_autopilot. */
export class ProposeBuyLeadAutopilotDto {
  /** The owner's own words about what to buy; compiled into structured filters. Leave out to start from the business. */
  @IsOptional() @IsString() @MaxLength(4000) rules?: string;
}

/** GET /indiamart/buyleads/roi — MCP get_buylead_roi. */
export class BuyLeadRoiQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}

/** POST /indiamart/buyleads/coach/apply — MCP apply_buylead_rule_suggestions. */
export class ApplyCoachDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  ids!: string[];
}

/** POST /indiamart/buyleads/coach/undo — MCP undo_buylead_tuning. */
export class UndoTuneDto {
  @IsString() @MaxLength(80) id!: string;
}
