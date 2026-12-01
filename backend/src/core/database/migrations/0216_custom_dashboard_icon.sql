-- Custom dashboards: optional theme icon shown in the sidebar, list and app.
ALTER TABLE "custom_dashboards" ADD COLUMN IF NOT EXISTS "icon" varchar(40);
