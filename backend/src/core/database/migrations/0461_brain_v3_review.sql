-- Chat brain v3 (P6): blind review of today's reply vs the v3 draft. Additive only.
-- brain_v3_pairs: one pair per customer turn (from a shadow turn, a local replay of a real chat, or
-- the AI sandbox). No FK to conversations: replayed chats may not exist in this database.
CREATE TABLE IF NOT EXISTS brain_v3_pairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source varchar(16) NOT NULL,
  turn_row_id uuid REFERENCES brain_v3_turns(id) ON DELETE SET NULL,
  conversation_ref text,
  customer_message_ref text,
  customer_text text NOT NULL DEFAULT '',
  context jsonb NOT NULL DEFAULT '[]'::jsonb,
  old_reply text NOT NULL DEFAULT '',
  old_by varchar(16) NOT NULL DEFAULT 'ai',
  v3_reply text NOT NULL DEFAULT '',
  v3_status varchar(16),
  v3_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  patterns text[] NOT NULL DEFAULT '{}',
  version_id text,
  cost_usd numeric(12, 6),
  turn_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS brain_v3_pairs_org_created_idx ON brain_v3_pairs (organization_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS brain_v3_pairs_turn_row_key ON brain_v3_pairs (turn_row_id) WHERE turn_row_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS brain_v3_pairs_org_source_msg_key ON brain_v3_pairs (organization_id, source, customer_message_ref) WHERE customer_message_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS brain_v3_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  pair_id uuid NOT NULL REFERENCES brain_v3_pairs(id) ON DELETE CASCADE,
  voter_id uuid NOT NULL,
  left_side varchar(8) NOT NULL,
  choice varchar(16) NOT NULL,
  winner varchar(16) NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT brain_v3_votes_choice_check CHECK (choice IN ('left', 'right', 'both_fine', 'both_bad')),
  CONSTRAINT brain_v3_votes_winner_check CHECK (winner IN ('old', 'v3', 'both_fine', 'both_bad')),
  CONSTRAINT brain_v3_votes_side_check CHECK (left_side IN ('old', 'v3'))
);
CREATE UNIQUE INDEX IF NOT EXISTS brain_v3_votes_pair_voter_key ON brain_v3_votes (pair_id, voter_id);
CREATE INDEX IF NOT EXISTS brain_v3_votes_org_idx ON brain_v3_votes (organization_id, created_at DESC);
