-- 0375: invite a team member by phone number (most MSME salesmen have no email). The invite link
-- goes to their WhatsApp; email stays for email invites. Additive only.
ALTER TABLE invitations ALTER COLUMN email DROP NOT NULL;
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS phone varchar(20);
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS name varchar(255);
CREATE INDEX IF NOT EXISTS invitations_org_phone_idx
  ON invitations (organization_id, phone) WHERE phone IS NOT NULL;
