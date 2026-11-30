-- Product video looks: which ready-made designs to use, rotate or one fixed, "My brand" colours. Additive.
CREATE TABLE IF NOT EXISTS "video_design_settings" (
  "organization_id" uuid PRIMARY KEY NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "looks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "mode" varchar(8) DEFAULT 'rotate' NOT NULL,
  "single_look" varchar(24),
  "brand_bg1" varchar(7),
  "brand_bg2" varchar(7),
  "brand_accent" varchar(7),
  "next_index" integer DEFAULT 0 NOT NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
