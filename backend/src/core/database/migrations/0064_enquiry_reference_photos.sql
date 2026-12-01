ALTER TABLE "lead_enquiries" ADD COLUMN "reference_photos" jsonb DEFAULT '[]'::jsonb NOT NULL;
