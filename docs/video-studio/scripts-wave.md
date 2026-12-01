# Script wave: morning AI scripts + brainstorm with AI (owner, 2026-11-11)

Owner ask: "scripts vagera bhi AI ready karke dega na — every morning iska bhi configuration ho,
and ad hoc bhi user scripts bana sake AI ke saath brainstorm karke, then video banane lage."

## 1. Morning brief plans (scheduled, fully custom per person or group)

Owner follow-up (2026-11-11): the morning scripts must be what each person wants. A member sets up
a custom morning brief for themself, and an owner / admin sets up different briefs for every team
member or group of members.

**Brief plan** (any number per org). Stored in `organizations.settings.videoStudio.briefPlans`
(array, validated in `studio-settings.util.ts`, no migration), each:

| Key | Type / default | Meaning |
|---|---|---|
| `id` | uuid | |
| `name` | text ≤ 80 | e.g. "My Instagram reels", "Showroom team daily" |
| `enabled` | boolean, `true` | |
| `recipients` | `{ userIds: uuid[], teamIds: uuid[], workGroupIds: uuid[] }` | Who gets it. Teams / work groups use the repo's existing team + work-group tables; each member of them gets their own drafts |
| `time` | `"HH:mm"`, `"08:00"` | Org local time |
| `days` | 0-6[], all | |
| `count` | 1-5, `2` | Scripts per person per morning |
| `mode` | `on_camera` / `faceless` / `avatar` / `mixed`, `on_camera` | |
| `instructions` | text ≤ 2000 | Free text the AI follows: goals, topics, style, audience, platform, do / don't ("short hook in Hinglish, one product per reel, end with a WhatsApp CTA") |
| `focus` | `{ productIds: uuid[], categoryIds: uuid[], offerIds: uuid[], useIdeas: boolean, useNewStock: boolean }` | What scripts are about; empty = AI picks from all |
| `tone` | friendly / expert / energetic / calm | |
| `language` | en / hi / hinglish | |
| `targetSeconds` | 15-120 | |
| `aspect` | 9:16 / 1:1 / 16:9 | |
| `notify` | boolean, `true` | In-app notification (and the repo's existing member channel) when ready |
| `createdBy` | uuid | |

Permissions: every member with MANAGE_MARKETING can create / edit / delete plans whose only
recipient is themself ("My morning brief"). Owner / admin can manage every plan and pick any
members, teams and work groups. A member sees the plans that include them (read-only if not theirs).

Runner (timer like `studio-cleanup.service.ts`; skipped when `DISABLE_BACKGROUND_WORKERS=true` or
in tests; every 10 minutes): for each enabled plan whose org-local time has passed on an allowed
day, for each resolved recipient with no drafts of this plan for today
(`studio_projects.source.daily = { planId, date }`), pick `count` subjects (honour `focus`; avoid
the recipient's last 14 days of daily subjects), create the projects for that member
(`createdBy` = member), write each script with `StudioScriptService.writeScript` passing the plan's
`instructions` / tone / language / length (add an `instructions` input to the script prompt), and
leave them in `draft`. One plan or member failing never stops the others. Spend is checked per
script as usual; dry run = deterministic fakes. `runNow(orgId, planId, userId?)` makes them on demand.

The morning brief a member sees ("My morning brief" on the Studio list page): today's drafts from
all their plans, each with its plan name, hook, length and "Open / Approve / Rewrite / Skip".

## 2. Brainstorm with AI (ad hoc)

`POST /api/video-studio/brainstorm` body
`{ messages: [{ role: 'user' | 'assistant', text }], productIds?, offerId?, mode?, targetSeconds?, language? }`
(at most 20 messages, 2000 chars each) → `{ reply: string, ideas: StudioBrainstormIdea[] }`
where `StudioBrainstormIdea = { id, title, hook, angle, outline: string[], brief, productIds,
targetSeconds, mode }`. Stateless (the client keeps the conversation). Uses `AiCoreService.generateStructured`
with the brand context (same as script writing; never invents prices), op `STUDIO_OPS.brainstorm`
registered like the other studio ops. Dry run returns deterministic fake ideas.

Picking an idea creates the project with `source = { brief: idea.brief, topic: idea.title,
productIds, targetSeconds }` and `mode`, then writes the script (existing endpoints), and the
person continues in the normal steps (edit / rewrite lines / approve → record or voice).

## 3. Surfaces

- Web: "New video" gets two ways in: "Quick" (today's form) and "Brainstorm with AI" (chat on the
  left, idea cards on the right, "Make this video" on a card). Studio list: a "My morning brief"
  section (today's drafts) and a "Morning briefs" tab: my plan(s) and, for owner / admin, every
  plan with a recipients picker (members, teams, work groups), all keys editable, "Run now" and a
  preview of who gets what.
- REST: `GET/POST /video-studio/brief-plans`, `PATCH/DELETE /video-studio/brief-plans/:id`,
  `POST /video-studio/brief-plans/:id/run` (`{ userId? }`), `GET /video-studio/morning-brief`
  (the caller's drafts of today).
- MCP: `studio_brainstorm` (AI cost, tier 2), `studio_list_brief_plans`, `studio_save_brief_plan`,
  `studio_delete_brief_plan` (asks), `studio_run_brief_plan` (asks, AI cost), `studio_get_morning_brief`.
  Hints for both pages, titles in `webMcpHints.ts`.
- Phone: the project list shows the "Ready this morning" drafts (they are normal projects).
- i18n english / hinglish / hindi for every new string. Flag rules as for the rest of the studio.
