-- Add DoubleTick broadcast support columns to the broadcasts table.
-- broadcast_type defaults to 'evolution' so all existing rows are unaffected.
ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS broadcast_type  varchar(20)  NOT NULL DEFAULT 'evolution',
  ADD COLUMN IF NOT EXISTS template_name   varchar(255),
  ADD COLUMN IF NOT EXISTS template_language varchar(20),
  ADD COLUMN IF NOT EXISTS template_placeholders jsonb NOT NULL DEFAULT '[]';
