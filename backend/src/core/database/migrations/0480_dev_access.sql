-- Developer access: passkeys, developers marked by a super admin, SSH keys synced to the prod
-- host, device-code sign-in for scripts/dev/dev-setup.sh and the short-lived dev tokens. Additive.
CREATE TABLE IF NOT EXISTS "user_passkeys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "credential_id" text NOT NULL,
  "public_key" text NOT NULL,
  "counter" integer DEFAULT 0 NOT NULL,
  "transports" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "rp_id" varchar(255) NOT NULL,
  "name" varchar(120) DEFAULT 'Passkey' NOT NULL,
  "device_type" varchar(32),
  "backed_up" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_passkeys_credential_uq" ON "user_passkeys" USING btree ("credential_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_passkeys_user_idx" ON "user_passkeys" USING btree ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "developers" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "marked_by" uuid,
  "marked_at" timestamp with time zone DEFAULT now() NOT NULL,
  "removed_at" timestamp with time zone,
  "removed_by" uuid,
  "coolify_status" varchar(24) DEFAULT 'none' NOT NULL,
  "coolify_updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dev_ssh_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "public_key" text NOT NULL,
  "fingerprint" varchar(80) NOT NULL,
  "comment" varchar(200),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_by_host_at" timestamp with time zone,
  "removed_at" timestamp with time zone,
  "removed_by" uuid
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dev_ssh_keys_user_idx" ON "dev_ssh_keys" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dev_ssh_keys_fp_idx" ON "dev_ssh_keys" USING btree ("fingerprint");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dev_device_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_code_hash" varchar(64) NOT NULL,
  "user_code" varchar(16) NOT NULL,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "user_id" uuid,
  "client_info" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "approved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dev_device_codes_hash_uq" ON "dev_device_codes" USING btree ("device_code_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dev_device_codes_user_code_uq" ON "dev_device_codes" USING btree ("user_code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dev_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "token_hash" varchar(64) NOT NULL,
  "device_code_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dev_tokens_hash_uq" ON "dev_tokens" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dev_tokens_user_idx" ON "dev_tokens" USING btree ("user_id");
