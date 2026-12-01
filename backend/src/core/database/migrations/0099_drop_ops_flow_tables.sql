-- Drop unused Operations Flows / Queues tables. Forms tables are kept.
DROP TABLE IF EXISTS ops_stage_submissions CASCADE;
DROP TABLE IF EXISTS ops_record_events CASCADE;
DROP TABLE IF EXISTS ops_records CASCADE;
DROP TABLE IF EXISTS ops_department_members CASCADE;
DROP TABLE IF EXISTS ops_flow_templates CASCADE;
DROP TABLE IF EXISTS ops_notification_rules CASCADE;
