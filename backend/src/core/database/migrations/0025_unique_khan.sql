CREATE TABLE "process_compilation_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"role" varchar(50) NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_compilation_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"process_definition_id" uuid,
	"status" varchar(50) DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_compilation_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"turn_number" integer NOT NULL,
	"user_message" text NOT NULL,
	"canonical_workflow_model" jsonb NOT NULL,
	"workflow_validation_status" varchar(50) NOT NULL,
	"compiler_warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confidence_metadata" jsonb NOT NULL,
	"organization_compiler_profile_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "process_compilation_messages" ADD CONSTRAINT "process_compilation_messages_session_id_process_compilation_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."process_compilation_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_compilation_sessions" ADD CONSTRAINT "process_compilation_sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_compilation_sessions" ADD CONSTRAINT "process_compilation_sessions_process_definition_id_process_definitions_id_fk" FOREIGN KEY ("process_definition_id") REFERENCES "public"."process_definitions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_compilation_snapshots" ADD CONSTRAINT "process_compilation_snapshots_session_id_process_compilation_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."process_compilation_sessions"("id") ON DELETE cascade ON UPDATE no action;