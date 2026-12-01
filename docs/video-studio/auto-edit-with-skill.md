# Auto edit with a skill

Upload a talking-head video, pick a video skill, see the credit cost, approve, get the finished
reel. Spec: Saurabh, 28 Nov 2026. Built on branch `claude/auto-edit-with-skill`.

## Why

Picking a skill only fed text to the planner. A project from "A video I already have" stayed at
`editLevel=keep`, `scenes=none`, no background, `fast` quality, so the render looked like the raw
upload (test project `0ffa3cfc-d103-4545-8b16-9756afd9d16d`, skill Perfect Edit).

## Skill `autoEdit` (step 1, also fixes the old wizard)

- Column `studio_skills.auto_edit` (jsonb, migration 0479). NULL = the skill has none.
- Shape and cleaning: `backend/src/modules/video-studio/skills/studio-skill-auto-edit.util.ts`
  (`editLevel`, `editQuality` high|medium|fast ("quality" = high), `scenes`, `aiVideo`,
  `maxAiVideoClips`, `background {replace, removal, fill, polish}`, `captions`, `music`, `sfx`,
  `endCard`, `faceSafeOverlays`).
- Picking a skill with a block (Brief, project create, the studio agent) runs
  `VideoStudioService.applyAutoEdit`: edit level, edit quality tier, a custom camera build when
  scenes are not `auto`, AI clips on/off, captions, music, sound effects, end card. A skill without
  a block leaves the person's settings alone. Only camera videos (recorded / uploaded) change.
- Web: skill editor → "Auto edit settings". MCP: `studio_save_skill` takes `autoEdit`.

## The auto edit flow

| Call | REST | MCP `studio_auto_edit` action |
|---|---|---|
| Skills, last used, brand, credits | `GET /video-studio/auto-edit/options` | `options` |
| Make the video with the skill's settings | `POST /video-studio/auto-edit/start` | `start` (`fromProjectId` copies another project's video) |
| Upload the video | existing take upload + `POST projects/:id/listen` | (copy only) |
| Whole cost, nothing spent | `GET /video-studio/auto-edit/:id/estimate?cheaper=` | `estimate` |
| Approve and run | `POST /video-studio/auto-edit/:id/confirm {confirmCostUsd}` | `confirm {confirmCostCredits}` |
| Stage and result | `GET /video-studio/auto-edit/:id` | `status` |

- Chain state lives in `timelineMeta.autoEdit` (`auto-edit/studio-auto-edit.util.ts`): stages
  upload → estimate → edit → background → render → done (or needs_confirm / failed).
- Money: the estimate prices the AI edit (`studio.estimate`) plus the background
  (`StudioBackgroundService.quoteForAutoEdit`: whole takes before the cut, an upper bound) plus the
  theme pick. Confirm splits the yes: the AI edit runs with `confirmed − background share`; after
  the edit the real background quote must fit what is left, else the chain stops at
  `needs_confirm` and notifies. Nothing is charged above the confirmed total.
- Hooks (queue workers, `video-studio.processor.ts`): after the timeline → `afterEdit` (theme
  background from the skill's theme lines, avoiding the last backgrounds in
  `studio_skill_variety`, then `backgrounds.apply`); after the background job → `afterBackground`
  (a failed cut-out falls back to a free soft blur, noted); after the final render / a failed run →
  `afterRender` (done, variety saved with the background, in-app + push notification).
- Brand check: the estimate names another organization of the person when the transcript or note
  mentions it more than the active one; the web asks Switch / Keep before the button unlocks.
- Web pages: `/dashboard/social/studio/auto` (upload + skill + note) and
  `/dashboard/social/studio/auto/[id]` (cost, progress, result). Entry: the 7th card on
  "New video" and the "Auto edit" button on the Studio videos page.

## Not done yet

- Face-safe overlays (spec 5.4): the flag is saved; the render does not move overlays out of the
  head-safe zone yet and the QA check does not count violations.
- Visual per line sync (5.3) and the 50–60% full-screen split: the existing full-edit scene
  writer decides; no new rule.
- Logo composited in the top band of the AI background (5.2 step 5), missing brand details list on
  the result screen.
- Resume after credits run out mid-job (the chain pauses at `needs_confirm`, the person approves
  the new estimate, which restarts the AI edit rather than resuming at the background).
- Perfect Edit's `autoEdit` values on prod (ids `1e2a306c-…` VentaIQ, `cc5d1806-…` Stone eXpert)
  are a prod data change waiting for the owner's OK.
