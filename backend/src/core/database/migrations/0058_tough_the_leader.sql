CREATE TABLE "meta_ad_attributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"lead_id" uuid,
	"meta_lead_id" varchar(64),
	"form_id" varchar(64),
	"ad_id" varchar(64),
	"ad_name" varchar(512),
	"campaign_id" varchar(64),
	"campaign_name" varchar(512),
	"adset_id" varchar(64),
	"adset_name" varchar(512),
	"phone" varchar(50),
	"source" varchar(32) DEFAULT 'lead_ads' NOT NULL,
	"created_time" timestamp with time zone,
	"raw_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meta_ad_insights_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"date" date NOT NULL,
	"level" varchar(16) NOT NULL,
	"object_id" varchar(64) NOT NULL,
	"object_name" varchar(512),
	"spend" numeric(14, 2) DEFAULT '0' NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meta_ads_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"ad_account_id" varchar(64),
	"access_token" text,
	"page_id" varchar(64),
	"sync_interval_minutes" integer DEFAULT 60 NOT NULL,
	"last_sync_at" timestamp with time zone,
	"status" varchar(32) DEFAULT 'disconnected' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_ads_connections_organization_id_unique" UNIQUE("organization_id")
);
--> statement-breakpoint
ALTER TABLE "meta_ad_attributions" ADD CONSTRAINT "meta_ad_attributions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ad_attributions" ADD CONSTRAINT "meta_ad_attributions_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ad_insights_daily" ADD CONSTRAINT "meta_ad_insights_daily_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ads_connections" ADD CONSTRAINT "meta_ads_connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meta_ad_attributions_org_meta_lead_uidx" ON "meta_ad_attributions" USING btree ("organization_id","meta_lead_id");--> statement-breakpoint
CREATE INDEX "meta_ad_attributions_org_idx" ON "meta_ad_attributions" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "meta_ad_attributions_lead_idx" ON "meta_ad_attributions" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "meta_ad_attributions_ad_idx" ON "meta_ad_attributions" USING btree ("organization_id","ad_id");--> statement-breakpoint
CREATE INDEX "meta_ad_attributions_campaign_idx" ON "meta_ad_attributions" USING btree ("organization_id","campaign_id");--> statement-breakpoint
CREATE INDEX "meta_ad_attributions_phone_idx" ON "meta_ad_attributions" USING btree ("organization_id","phone");--> statement-breakpoint
CREATE INDEX "meta_ad_attributions_created_time_idx" ON "meta_ad_attributions" USING btree ("organization_id","created_time");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_ad_insights_daily_uidx" ON "meta_ad_insights_daily" USING btree ("organization_id","date","level","object_id");--> statement-breakpoint
CREATE INDEX "meta_ad_insights_daily_org_date_idx" ON "meta_ad_insights_daily" USING btree ("organization_id","date");--> statement-breakpoint
CREATE INDEX "meta_ads_connections_org_idx" ON "meta_ads_connections" USING btree ("organization_id");