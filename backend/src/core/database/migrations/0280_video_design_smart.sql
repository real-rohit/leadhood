-- Video looks: "Match the content" becomes the default mode. Rows the rotation pointer created by
-- itself (never saved by a person) move to it too; a saved choice is kept.
ALTER TABLE "video_design_settings" ALTER COLUMN "mode" SET DEFAULT 'smart';
--> statement-breakpoint
UPDATE "video_design_settings" SET "mode" = 'smart' WHERE "updated_by" IS NULL AND "mode" = 'rotate';
