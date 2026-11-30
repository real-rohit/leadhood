-- §10bb: optional "when this stage's exit criteria are met, move the lead to …" per stage — for the
-- straight parts of a pipeline (branch stages keep being reached by auto-move rules). Additive.
ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "auto_advance_to_stage_id" uuid REFERENCES "lead_stages"("id") ON DELETE SET NULL;
