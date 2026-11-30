-- Leadhood: "hot" starts at intent score 40 (was 60); a new monitor alerts from 40 by default.
ALTER TABLE "hunt_monitors" ALTER COLUMN "min_score" SET DEFAULT 40;
