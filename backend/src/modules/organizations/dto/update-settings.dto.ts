import { IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { APP_LANGUAGES, type AppLanguage } from '../../../shared/i18n/app-languages.js';

export class UpdateSettingsDto {
  @IsOptional()
  @IsObject()
  businessProfile?: Record<string, any>;

  @IsOptional()
  @IsObject()
  whatsapp?: Record<string, any>;

  @IsOptional()
  @IsObject()
  aiSettings?: Record<string, any>;

  @IsOptional()
  @IsObject()
  notificationDefaults?: {
    /** When false, CRM stops WhatsApp pings to agents. Default true. */
    agentWhatsAppEnabled?: boolean;
  };

  @IsOptional()
  @IsObject()
  workflowDefaults?: Record<string, any>;

  @IsOptional()
  @IsObject()
  externalIntegrations?: Record<string, any>;

  @IsOptional()
  @IsObject()
  escalationSla?: Record<string, any>;

  @IsOptional()
  @IsObject()
  escalationRouting?: Record<string, any>;

  /** Org timezone (IANA) — business days, reports, send windows. */
  @IsOptional()
  @IsString()
  timezone?: string;

  /** Auto escalation pool — see escalation-auto-pool.util.ts. */
  @IsOptional()
  @IsObject()
  escalationAutoPool?: Record<string, any>;

  @IsOptional()
  @IsObject()
  businessHours?: Record<string, any>;

  /** How the AI shares products in chat — see products/product-sharing-settings.util.ts. */
  @IsOptional()
  @IsObject()
  productSharing?: Record<string, any>;

  /** How the AI finds products — see products/discovery/product-discovery-settings.util.ts. */
  @IsOptional()
  @IsObject()
  productDiscovery?: Record<string, any>;

  /** Photo types + AI rules for photos — see products/product-media-settings.util.ts. */
  @IsOptional()
  @IsObject()
  productMedia?: Record<string, any>;

  /** Product details per category (WhatsApp group AI) — see products/product-fields-settings.util.ts. */
  @IsOptional()
  @IsObject()
  productFields?: Record<string, any>;

  /** Capability packs e.g. { productEnquiries: true } */
  @IsOptional()
  @IsObject()
  enabledModules?: Record<string, any>;

  /**
   * Product enquiry drafting hints for the AI tool (per business).
   * e.g. { defaultUnit: "sqft", aiInstructions: "Prefer trade names from customer message" }
   */
  @IsOptional()
  @IsObject()
  productEnquiriesConfig?: {
    defaultUnit?: string;
    aiInstructions?: string;
  };

  /** Calling code prepended to local phones (e.g. 91). Digits only. */
  @IsOptional()
  @IsString()
  @MaxLength(4)
  defaultCountryCode?: string;

  /**
   * Deprecated — accepted so an open old settings tab can still save, but
   * ignored. Working app builds are platform-wide: PUT /admin/mobile-app-policy.
   */
  @IsOptional()
  @IsObject()
  mobileAppPolicy?: {
    allowedVersionCodes?: number[];
    minBuildNumber?: number;
    playStoreUrl?: string;
  };

  /** Language of task-card briefs (Customer said / Do this): any app language. */
  @IsOptional()
  @IsIn([...APP_LANGUAGES])
  taskBriefLanguage?: AppLanguage;

  /** Owner's names for the Operations menu ({ 'ops-planning': 'Production plan', ... }). */
  @IsOptional()
  @IsObject()
  opsNavLabels?: Record<string, string>;

  /** Low-stock alerts also go on WhatsApp from the notifier number (default on). */
  @IsOptional()
  @IsBoolean()
  opsStockAlertWhatsapp?: boolean;

  /** Ad ROI: Operations Form whose lead-linked slips are customer visits. null clears it. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  adRoiVisitFormId?: string | null;
}
