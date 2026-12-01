-- Product video music: the org's music tracks (uploaded audio in storage), on/off and volume.
ALTER TABLE "video_design_settings" ADD COLUMN IF NOT EXISTS "music" jsonb DEFAULT '{}'::jsonb NOT NULL;
