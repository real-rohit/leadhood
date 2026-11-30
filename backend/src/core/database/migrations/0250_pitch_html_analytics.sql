-- 0250: Digital pitches — own HTML page per pitch + per-visit reading analytics. Additive.
ALTER TABLE "pitches" ADD COLUMN IF NOT EXISTS "html" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pitch_sessions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "pitch_id" uuid NOT NULL REFERENCES "pitches"("id") ON DELETE CASCADE,
  "visitor_id" varchar(40) NOT NULL,
  "device" varchar(16),
  "referrer" varchar(200),
  "active_ms" integer DEFAULT 0 NOT NULL,
  "max_scroll" smallint DEFAULT 0 NOT NULL,
  "sections" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "clicks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pitch_sessions_pitch_idx" ON "pitch_sessions" ("pitch_id", "started_at" DESC);
