# 03 — Progress

> Live checklist + dated log. Read this first to resume. Update it as work happens.

## Where we are

Phases 1–4 complete on `feat/lead-fields-dictionary` (@ `d94482662`, master merged in, all checks green:
backend 1705 tests, web tsc, mobile analyze 0 errors/warnings + 132 tests). **Waiting for the owner to push
to master (deploy)** — the new app build needs the new backend. Web not yet clicked through in a browser
(local login needed). Owner's 6 decisions taken as the suggested defaults (they only shape the
**proposed** Stone eXpert dictionary — editable in AI Orchestration → Lead Fields).

## Checklist

### Setup
- [x] Deep dive of stores, key surfaces and prod data → `01-findings.md`
- [x] Plan → `02-plan.md`
- [x] Branch `feat/lead-fields-dictionary` from `master` @ `ae44da4fa`
- [x] Owner decisions 1–6 → suggested defaults

### Phase 1 — Dictionary + settings + MCP
- [x] `lead-fields.util.ts` (per-org fields, roles, signals, starter template, proposal, validation, index) + tests
- [x] `LeadFieldsService` + `GET/PUT /ai/lead-fields` (settings.leadFields, 60s cache, proposal when unsaved)
- [x] MCP `get_lead_fields` / `update_lead_fields` + guide area + descriptions
- [x] Web "Lead Fields" tab; exit-criteria + customer-type editors pick keys from the dictionary
- [x] Server rejects unknown criteria / customer-type keys once the dictionary is saved (web + MCP)

### Phase 2 — Signals
- [x] `first_reply_sent`, `product_shared`, `price_shared`, `quote_sent` detected from messages / quotes
- [x] Stage gate + AI panel read them
- [ ] Verify stuck stages move on prod (baseline: 0 leads with a signal criterion met)

### Phase 3 — AI writes through the dictionary
- [x] `update_lead_info` schema with label + description; keys normalized; human lock on write
- [x] `resolveRequiredFields` dedupes by Lead Field (stage `location` + type `customerCity` = one field)
- [x] Agent edits: `PATCH /leads/:id/fields` (facts, agent-confirmed); `/ai-facts` routes to it; create lead with `fields`
- [ ] Compare AI fact-save rate after deploy (baseline: 139 in 15 days)

### Phase 4 — One resolver for every reader
- [x] Profile resolver uses the org dictionary (facts > extracted > customer_data > ai_memory, aliases)
- [x] Backend readers: follow-ups, summary cards, task brief, quotes, product search, continuity, holding message, nurture name, park timeline, memory qualification, AI panel
- [x] Lead Intelligence filters: `lead_field` source; widgets and list share one SQL value; old saved filters upgrade
- [x] API: `leadFields` / `qualification` on lead detail, `fieldRoles` on inbox + leads lists
- [x] Web: lead page, lists, inbox, filters, stop-labels settings
- [x] Mobile: profile, chips, edit/create, filter sheet, stop-label resume message — 1.0.0+29
- [x] Remaining backend: agent notifications, escalation WhatsApp details, hasBudget/search, Instagram 24h window
- [ ] Remove dead slim jsonb projections once web + mobile moved

### Same branch — owner's user's issues (2026-10-09)
- [x] AI stop labels (org setting): label on chat → no AI reply, no handoff / holding message, no follow-ups, no auto-resume; removing it resumes; REST + MCP
- [x] Holding message once per 24h per chat; product named only when the customer stated it
- [x] Web settings UI for stop labels (AI Orchestration → Handoff Rules)
- [ ] Owner sets the stop labels (e.g. Non-Stone Business, Auto-Reply, BUSINESS_AUTOREPLY) after deploy

### Phase 5 — Data cleanup (owner approval)
- [ ] Backfill dry run + backup
- [ ] Backfill run
- [ ] Drop `industry_data`, strip dead `ai_memory` keys, one summary
- [ ] Memory worker job-name fix (owner: cost/model)

## Baselines (prod, 2026-10-09)

- Leads with any signal criterion satisfied: 0
- AI customer-type fact saves, last 15 days: 139 (~4,000 active leads)
- Active IG/Messenger chats (15d): 48 · real phone on lead: 16 · empty: 28 · PSID in phone: 4
- Escalation holding messages (24h): 104 to 100 chats; 52 caused by Validate blocking replies to auto-replies

## Log

- **2026-10-09** — Deep dive (3 code agents + prod DB). Findings, plan and this tracker written. Branch created.
  Same day on master, related: social-chat phone capture + "ask WhatsApp first" (`ae44da4fa`); DB load fixes
  (`eb1e3343f`, `4d84bad4a`).
- **2026-10-09** — Clarified with owner: dictionary is per org, nothing hard-coded; code finds meanings via
  field `role` (fixed role list), only name/phone/email/company + the signal list are fixed. Mobile: only
  phase 4 needs an app build, designed so later dictionary edits need none. Work lives in worktree
  `.claude/worktrees/lead-fields-dictionary` (another session reuses `call-feed-fix`).
- **2026-10-10** — Phases 1–4 backend built (`e55d20758`, `5dd23f064`); full backend suite green except the
  two live-Postgres integration suites. Added AI stop labels + holding-message fixes for the owner's user.
  Web, mobile and remaining backend split across parallel agents.
- **2026-10-10** — All parts done and merged with master (`d94482662`). Master push (deploy) left to the
  owner. APK 1.0.0+29 with Lead Fields built separately — install only after the backend is deployed.
  Follow-ups API has no fieldRoles yet (mobile follow-ups screen shows no fact chips).
