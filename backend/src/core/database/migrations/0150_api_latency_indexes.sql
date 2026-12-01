-- Indexes for the APIs that slowed down after the 70k-lead import (latency sampler, Oct 2026).
-- Each expression/predicate matches its query textually so the planner can use it.
-- On prod run scripts/ops/create_latency_indexes_concurrently.sql first: CREATE INDEX here
-- (inside the migration transaction) would block writes on messages while it builds;
-- IF NOT EXISTS then makes this migration a no-op.

-- Inbox list, default "human" sort (inbox.service.ts list query).
CREATE INDEX IF NOT EXISTS conversations_org_inbox_sort_idx
ON conversations (organization_id, (COALESCE(last_human_message_at, last_message_at, created_at)) DESC NULLS LAST, created_at DESC)
WHERE deleted_at IS NULL;
--> statement-breakpoint
-- Inbox list, sort=all / last_message / activity.
CREATE INDEX IF NOT EXISTS conversations_org_last_msg_sort_idx
ON conversations (organization_id, last_message_at DESC, created_at DESC)
WHERE deleted_at IS NULL;
--> statement-breakpoint
-- Leads list (ORDER BY created_at), dashboard daily creations and monthly revenue windows.
CREATE INDEX IF NOT EXISTS leads_live_org_created_idx
ON leads (organization_id, created_at)
WHERE deleted_at IS NULL;
--> statement-breakpoint
-- Notification bell: unread for a user, newest first.
CREATE INDEX IF NOT EXISTS notifications_user_unread_created_idx
ON notifications (user_id, organization_id, created_at DESC)
WHERE read_at IS NULL AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS notifications_user_live_created_idx
ON notifications (user_id, organization_id, created_at DESC)
WHERE deleted_at IS NULL;
--> statement-breakpoint
-- Tasks list: open tasks per org by priority then age.
CREATE INDEX IF NOT EXISTS tasks_live_org_status_prio_created_idx
ON tasks (organization_id, status, priority DESC, created_at DESC)
WHERE deleted_at IS NULL;
--> statement-breakpoint
-- Photo gallery + photo insights (imageFilter / hasMediaRef in listPhotoGallery).
CREATE INDEX IF NOT EXISTS messages_customer_images_org_created_idx
ON messages (organization_id, created_at DESC)
WHERE deleted_at IS NULL AND sender_type = 'customer'
  AND (metadata->>'mediaType' = 'image'
    OR COALESCE(metadata->>'mimeType', '') LIKE 'image/%'
    OR COALESCE(metadata->>'storageKey', '') ~* '\.(jpe?g|png|webp|gif)$'
    OR lower(trim(content)) IN ('[image]', '[photo]', '[pic]'))
  AND (COALESCE(trim(metadata->>'storageKey'), '') <> ''
    OR COALESCE(trim(metadata->>'mediaUrl'), '') <> '');
--> statement-breakpoint
-- Transcription backfill status: pending call recordings.
CREATE INDEX IF NOT EXISTS messages_pending_call_transcript_idx
ON messages (organization_id)
WHERE deleted_at IS NULL AND is_internal = true
  AND ((metadata->>'isCallRecording')::boolean = true)
  AND ((metadata->>'transcript') IS NULL);
--> statement-breakpoint
-- Transcription backfill status: pending customer voice notes.
CREATE INDEX IF NOT EXISTS messages_pending_audio_transcript_idx
ON messages (organization_id)
WHERE deleted_at IS NULL AND is_internal = false
  AND ((metadata->>'transcript') IS NULL)
  AND ((metadata->>'mediaType' = 'audio') OR (metadata->>'type' = 'audio') OR (metadata->>'mimeType' ILIKE 'audio/%'));
