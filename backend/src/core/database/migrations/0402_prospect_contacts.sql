-- AI prospect research R3: the phone number a company publishes on its website.
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "phone" varchar(40);
