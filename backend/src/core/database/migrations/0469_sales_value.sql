-- Package S3 (sale values): estimates, confirm list, group question. Values, standings and the estimate
-- basis live in the existing sales columns and sales.metadata; settings in organizations.settings.salesValue.
-- Only an index for the confirm list and the reminder (sales whose value is estimated or missing).
CREATE INDEX IF NOT EXISTS "sales_org_to_confirm_idx"
  ON "sales" ("organization_id", "salesperson_id", "sale_date")
  WHERE "status" <> 'cancelled' AND "value_standing" IN ('estimated', 'missing');
