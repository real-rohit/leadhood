-- Single-agent architecture (2026-09-24): removes the ai_agent_profiles mechanism entirely.
-- An org now runs one consistent AI identity (see business_profiles.agent_identity_name /
-- .agent_persona / .tone_of_voice / .advanced_prompt) instead of multiple per-channel/segment
-- agent profiles. See ai-orchestration-redesign/06-current-state-and-resume-guide.md §10s.
--
-- Hand-written (not drizzle-kit generate): this repo's drizzle snapshot metadata is stale
-- relative to migrations 0108-0115 (already-applied tables like whatsapp_group_messages /
-- segment_playbooks / conversation_events show up as spurious CREATE TABLE statements in a
-- `generate` diff). Follows the same hand-written-drop convention as 0099 and 0104.

-- 1. New home for the org's single AI identity prompt override (replaces ai_agent_profiles.prompt).
ALTER TABLE "business_profiles" ADD COLUMN "advanced_prompt" text;

-- 2. Preserve each org's real AI identity before the source table is dropped. An org could have
--    had several ai_agent_profiles rows (per-channel/segment personas); pick the one bound to the
--    most real (non-playground) instances as "primary" — ties broken by oldest row. Only fills
--    business_profiles columns that are still empty, so this never clobbers a value an admin may
--    already have set directly on the business profile.
WITH instance_counts AS (
  SELECT agent_id, count(*) AS cnt FROM "whatsapp_instances" WHERE agent_id IS NOT NULL GROUP BY agent_id
  UNION ALL
  SELECT agent_id, count(*) AS cnt FROM "instagram_instances" WHERE agent_id IS NOT NULL GROUP BY agent_id
  UNION ALL
  SELECT agent_id, count(*) AS cnt FROM "messenger_instances" WHERE agent_id IS NOT NULL GROUP BY agent_id
),
totals AS (
  SELECT agent_id, sum(cnt) AS total FROM instance_counts GROUP BY agent_id
),
ranked AS (
  SELECT
    aap.*,
    COALESCE(t.total, 0) AS instance_count,
    row_number() OVER (
      PARTITION BY aap.organization_id
      ORDER BY COALESCE(t.total, 0) DESC, aap.created_at ASC
    ) AS rn
  FROM "ai_agent_profiles" aap
  LEFT JOIN totals t ON t.agent_id = aap.id
)
UPDATE "business_profiles" bp
SET
  agent_identity_name = COALESCE(bp.agent_identity_name, r.agent_identity_name, r.name),
  agent_persona = COALESCE(bp.agent_persona, r.agent_persona),
  tone_of_voice = COALESCE(bp.tone_of_voice, r.tone_of_voice),
  advanced_prompt = COALESCE(bp.advanced_prompt, r.prompt)
FROM ranked r
WHERE r.rn = 1 AND r.organization_id = bp.organization_id;

-- 3. Drop agent_id FK columns from every table that used to scope rows to one agent profile.
--    Dropping the column also drops its FK constraint.
ALTER TABLE "ai_behavior_rules" DROP COLUMN IF EXISTS "agent_id";
ALTER TABLE "ai_learning_reviews" DROP COLUMN IF EXISTS "agent_id";
ALTER TABLE "ai_decision_traces" DROP COLUMN IF EXISTS "agent_id";
ALTER TABLE "whatsapp_instances" DROP COLUMN IF EXISTS "agent_id";
ALTER TABLE "instagram_instances" DROP COLUMN IF EXISTS "agent_id";
ALTER TABLE "messenger_instances" DROP COLUMN IF EXISTS "agent_id";
ALTER TABLE "followup_rules" DROP COLUMN IF EXISTS "agent_id";

-- 4. lead_conversation_states.active_agent_id — confirmed dead (never read/written anywhere in
--    the codebase) alongside the agent-profile removal.
DROP INDEX IF EXISTS "lead_conversation_states_agent_idx";
ALTER TABLE "lead_conversation_states" DROP COLUMN IF EXISTS "active_agent_id";

-- 5. flow_graphs — per-agent-profile node/edge flow builder. Its frontend
--    (flow-builder/ConfigSidebar.tsx, CustomNodes.tsx) was already fully orphaned (zero imports)
--    before this removal.
DROP TABLE IF EXISTS "flow_graphs" CASCADE;

-- 6. The table itself.
DROP TABLE IF EXISTS "ai_agent_profiles" CASCADE;
