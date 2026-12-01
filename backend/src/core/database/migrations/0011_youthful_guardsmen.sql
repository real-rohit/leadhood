CREATE TABLE "buying_signal_keywords" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"keyword" varchar(255) NOT NULL,
	"score_weight" integer DEFAULT 20 NOT NULL,
	"match_type" varchar(20) DEFAULT 'contains' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "buying_signal_keywords" ADD CONSTRAINT "buying_signal_keywords_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "buying_signals_org_idx" ON "buying_signal_keywords" USING btree ("organization_id");