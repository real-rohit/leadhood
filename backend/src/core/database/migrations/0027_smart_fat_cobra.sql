ALTER TABLE "lead_states" DROP CONSTRAINT "lead_states_active_process_id_processes_id_fk";
--> statement-breakpoint
ALTER TABLE "lead_states" ADD CONSTRAINT "lead_states_active_process_id_process_definitions_id_fk" FOREIGN KEY ("active_process_id") REFERENCES "public"."process_definitions"("id") ON DELETE set null ON UPDATE no action;