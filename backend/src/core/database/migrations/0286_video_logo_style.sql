-- Product video logo card: colour and transparency (100 = no card, the logo as it is; default).
ALTER TABLE "video_design_settings" ADD COLUMN IF NOT EXISTS "logo_card_color" varchar(7) DEFAULT '#ffffff' NOT NULL;
--> statement-breakpoint
ALTER TABLE "video_design_settings" ADD COLUMN IF NOT EXISTS "logo_card_transparency" integer DEFAULT 100 NOT NULL;
