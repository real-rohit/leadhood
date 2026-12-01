-- Detail pages of data set rows: the address each row links to, when its detail columns were read
-- (or the read gave up), and why it failed. Rows still waiting for detail use the partial index.
ALTER TABLE capture_dataset_rows ADD COLUMN IF NOT EXISTS detail_url text;
--> statement-breakpoint
ALTER TABLE capture_dataset_rows ADD COLUMN IF NOT EXISTS detail_at timestamptz;
--> statement-breakpoint
ALTER TABLE capture_dataset_rows ADD COLUMN IF NOT EXISTS detail_error varchar(120);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS capture_dataset_rows_need_detail ON capture_dataset_rows (dataset_id) WHERE detail_at IS NULL AND detail_url IS NOT NULL;
