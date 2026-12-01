-- Meta 360 WS5: Messenger / Instagram webhooks find the account by page id / Instagram id.
-- Plain indexes on purpose: old data can hold the same page in two orgs, so a unique index
-- could fail. The code picks one row (connected, newest connection) and logs the others.
CREATE INDEX IF NOT EXISTS "messenger_instances_page_id_idx" ON "messenger_instances" ("page_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "instagram_instances_page_id_idx" ON "instagram_instances" ("page_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "instagram_instances_ig_account_id_idx" ON "instagram_instances" ("instagram_account_id");
