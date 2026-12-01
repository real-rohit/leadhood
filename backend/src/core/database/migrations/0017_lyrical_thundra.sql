DROP INDEX "leads_stage_idx";--> statement-breakpoint
CREATE INDEX "leads_stage_id_idx" ON "leads" USING btree ("stage_id");--> statement-breakpoint
UPDATE "leads" SET "ai_memory" = jsonb_set("ai_memory", '{stage}', to_jsonb("stage"::text));--> statement-breakpoint
ALTER TABLE "leads" DROP COLUMN "stage";--> statement-breakpoint
DROP TYPE "public"."lead_stage";