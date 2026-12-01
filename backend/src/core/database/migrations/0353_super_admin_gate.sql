-- 0353: Super Admin gate (plan 9.3). PIN / WhatsApp OTP unlock of a short Super Admin session
-- from the Leadhood org header, with lockouts and an audit log. Plus WhatsApp number roles
-- (sales / OTP sender; operations notifications stay is_default_agent_notifier). Additive only.
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "is_sales_number" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "is_otp_sender" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "super_admin_elevations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "organization_id" uuid,
  "token_hash" varchar(128) NOT NULL,
  "method" varchar(16) NOT NULL,
  "channel" varchar(8) DEFAULT 'web' NOT NULL,
  "user_agent_hash" varchar(128),
  "ip" varchar(64),
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "last_seen_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "super_admin_elevations_token_idx" ON "super_admin_elevations" ("token_hash");
--> statement-breakpoint
ALTER TABLE "super_admin_elevations" ADD COLUMN IF NOT EXISTS "channel" varchar(8) DEFAULT 'web' NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "super_admin_elevations_user_idx" ON "super_admin_elevations" ("user_id", "expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "super_admin_gate_audit" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "organization_id" uuid,
  "elevation_id" uuid,
  "event" varchar(32) NOT NULL,
  "http_method" varchar(8),
  "path" varchar(512),
  "ok" boolean DEFAULT true NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "ip" varchar(64),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "super_admin_gate_audit_created_idx" ON "super_admin_gate_audit" ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "super_admin_gate_audit_user_idx" ON "super_admin_gate_audit" ("user_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "super_admin_gate_attempts" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "failed_count" integer DEFAULT 0 NOT NULL,
  "lock_count" integer DEFAULT 0 NOT NULL,
  "locked_until" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "super_admin_gate_otps" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "code_hash" varchar(128) NOT NULL,
  "sent_to_hint" varchar(16),
  "whatsapp_instance_id" uuid,
  "attempts" integer DEFAULT 0 NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "super_admin_gate_otps_user_idx" ON "super_admin_gate_otps" ("user_id", "created_at");
