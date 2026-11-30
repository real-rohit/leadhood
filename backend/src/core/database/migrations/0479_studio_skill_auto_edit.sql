-- "Auto edit with a skill" (Video Studio). Additive only.
-- studio_skills.auto_edit: how picking the skill sets up an uploaded talking-head video (edit
-- level, quality, scenes, AI clips, background, captions, music, sound effects, end card).
-- NULL = the skill has none and the defaults apply (full edit, auto scenes, no background change,
-- no AI clips), so every existing skill keeps working unchanged.
ALTER TABLE "studio_skills" ADD COLUMN IF NOT EXISTS "auto_edit" jsonb;
