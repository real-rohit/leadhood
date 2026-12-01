import { IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';

export class LeadQueryDto {
  @IsString()
  @IsOptional()
  search?: string;

  @IsString()
  @IsOptional()
  stageId?: string;

  @IsString()
  @IsOptional()
  assignedUserId?: string;

  @IsString()
  @IsOptional()
  priority?: string;

  @IsString()
  @IsOptional()
  productId?: string;

  @IsString()
  @IsOptional()
  tag?: string;

  @IsOptional()
  @Transform(({ value }) => parseInt(value as string, 10))
  page?: number;

  @IsOptional()
  @Transform(({ value }) => parseInt(value as string, 10))
  limit?: number;

  @IsString()
  @IsOptional()
  startDate?: string;

  @IsString()
  @IsOptional()
  endDate?: string;

  @IsString()
  @IsOptional()
  hasBudget?: string;

  /** CSV of Operations Form ids: leads that filled one of them (form ↔ lead link). */
  @IsString()
  @IsOptional()
  filledFormId?: string;

  /** Lead origin filter: WhatsApp/IG/FB provider instance id, or `indiamart`. */
  @IsString()
  @IsOptional()
  instanceId?: string;

  @IsString()
  @IsOptional()
  sortBy?: string;

  @IsString()
  @IsOptional()
  sortOrder?: string;

  /** JSON-stringified CanonicalFilterSpec (filters + logic only) */
  @IsString()
  @IsOptional()
  filters?: string;

  @IsString()
  @IsOptional()
  segmentId?: string;

  /** Csv of segment ids to leave out (untyped leads are kept). Broadcasts/campaigns add non-sell customer types here. */
  @IsString()
  @IsOptional()
  excludeSegmentId?: string;

  @IsString()
  @IsOptional()
  engagementStatusId?: string;

  /** Match leads whose intent_ids JSON array contains this intent id. */
  @IsString()
  @IsOptional()
  intentId?: string;

  @IsString()
  @IsOptional()
  nurtureDeliveryState?: string;

  /**
   * §10bh: only leads whose customer has not written for at least N days (or, if they never wrote,
   * whose lead came in N+ days ago) — e.g. 30 = the "cold" follow-up bucket, for broadcasts.
   */
  @IsString()
  @IsOptional()
  customerSilentMinDays?: string;

  /** Filter CRM leads matched from a Meta ad (via meta_ad_attributions). */
  @IsString()
  @IsOptional()
  metaAdId?: string;

  /** Filter CRM leads matched from a Meta campaign. */
  @IsString()
  @IsOptional()
  metaCampaignId?: string;

  /** Ad lead score band(s), CSV of hot, warm, cold (Meta ad leads only). */
  @IsString()
  @IsOptional()
  adIntent?: string;

  /** When true (or '1'), only leads with any Meta attribution (optionally date-bounded). */
  @IsString()
  @IsOptional()
  metaMatched?: string;

  /** Extracted / imported lead type. Use `__na__` for leads with no lead type. */
  @IsString()
  @IsOptional()
  leadType?: string;

  /** Phone calling code (91, 971, 1). Use `__na__` for leads with no phone. */
  @IsString()
  @IsOptional()
  phoneCountryCode?: string;

  /**
   * AI orchestration redesign, segmentation rebuild (see ai-orchestration-redesign/02-plan.md §4).
   * Filter by `leads.segment_classification_status` — currently only meaningful value is
   * `'provisional'` (mid-confidence auto-classification, flagged for human review).
   */
  @IsString()
  @IsOptional()
  segmentClassificationStatus?: string;

  /** 'provisional' (AI guess waiting for review) | 'conflict' (AI disagrees with a staff label) | 'any'. */
  @IsString()
  @IsOptional()
  segmentReview?: string;

  /** When true/1/yes, only leads assigned or reassigned in the last 7 days. */
  @IsString()
  @IsOptional()
  recentlyAssigned?: string;
}
