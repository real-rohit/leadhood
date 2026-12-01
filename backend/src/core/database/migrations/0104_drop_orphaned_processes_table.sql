-- Orphaned table, never queried anywhere in the codebase (confirmed via grep across the full repo
-- during the AI orchestration redesign, see ai-orchestration-redesign/01-current-architecture-findings.md
-- Q12 follow-up). Not the same thing as process_definitions (the real, live Goal Engine DAG table).
DROP TABLE IF EXISTS "processes";
