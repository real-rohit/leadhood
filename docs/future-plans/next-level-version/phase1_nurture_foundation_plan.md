# Phase 1 — Nurture Foundation

**Status:** Planning — **implement this first**  
**Audience:** Coding agent (including cheaper models) — follow this doc literally; do not invent product scope.  
**Constraint:** **Business-agnostic.** No industry-specific segments, copy, products, or “visit factory” logic in core code. Owners configure vocabulary + playbooks.

**Related:** [ROADMAP.md](./ROADMAP.md) · [phase2_ai_selling_plan.md](./phase2_ai_selling_plan.md) · [phase3_human_collab_plan.md](./phase3_human_collab_plan.md) · [phase4_ai_bos_plan.md](./phase4_ai_bos_plan.md) · [vision_doc.md](./vision_doc.md)

**Channel background (read, don’t re-derive):** `crm_followup_fixes/12_provider_aware_messaging_policy.md`  
**Migrations:** follow `.cursor/rules/drizzle-migrations.mdc` — schema TS → `npm run db:generate` → review → `db:migrate`. **Never** orphan SQL / `db:push` for prod.

---

## 0. Anti-drift rules (READ FIRST)

### MUST

1. Split work into **1A then 1B**. Do not start 1B until 1A acceptance checks pass.
2. Keep **playbooks** (business WHEN/WHAT) separate from **channel delivery** (CAN WE SEND).
3. Treat **Evolution ≠ DoubleTick**. WhatsApp is not one provider.
4. Reuse existing follow-up stack: `lead_followups`, `FollowupsService`, `FollowupsWorker`, `FollowupLifecycleService.resolveMessagingPolicy`, cold/stuck scanners.
5. Classifier output may **only** use org vocabulary IDs/slugs — never freeform inventing new segment names into the lead’s canonical fields.
6. `leads.tags` (freeform `string[]`) and `leads.stageId` (pipeline) **stay**. Phase 1 adds **new** fields; do not overload `tags` or `stageId` as Intent/Segment/Engagement.
7. Pipeline stage Won/Lost (or org equivalent terminal stages) = leave nurture queue. Engagement status is **orthogonal** to pipeline stage.

### MUST NOT

1. Do **not** implement Phase 2 closing / ask-for-sale runtime.
2. Do **not** implement Phase 3 “My work” human OS / full quantity command center (light filters OK in 1A).
3. Do **not** hardcode marble / Home Buyer / factory visit / white marble examples in backend enums or default DB seeds as *required* product data. Optional **starter template JSON** that owner imports is OK if clearly labeled and not referenced in runtime `if (segment === 'home_buyer')`.
4. Do **not** create per-channel copies of full playbooks (no `playbook_messenger` vs `playbook_evolution` tables for the same segment ladder).
5. Do **not** rewrite Goal Engine / Process Manager for Phase 1.
6. Do **not** skip channel pre-flight before sending a follow-up.
7. Do **not** create a second lead when Evolution bridge gets a reply — merge to same lead by phone/org.

### Ambiguity rule

If this doc and existing code conflict on **safety** (window closed send, duplicate leads, migrations): **prefer not sending / not duplicating / journaled migration**. Ask the user before inventing new product behavior outside §0–§8.

---

## 1. Slices

| Slice | Name | Ships |
|-------|------|--------|
| **1A** | Understand + never-empty NFD + session keeper | Vocab, lead taxonomy fields, classifier, NFD invariant, window-aware policy + fast lane, UI badges/card/filters, org channel settings (without full playbook editor) |
| **1B** | Playbooks + Evolution bridge | Segment playbooks CRUD + resolve-on-fire, catalog/related strategy hooks, `CONTINUE_ON_EVOLUTION` with context intro + same-lead reply |

**Default for cheap agents:** complete **1A only** unless the user explicitly says “do 1B”.

---

## 2. Goals (Phase 1 complete = 1A + 1B)

1. Every live lead is understood: **segment** + **intent[]** + **engagementStatus**.
2. Every live lead has NFD **or** an explicit non-send holding state (`window_blocked` / human due) — never “forgotten silent”.
3. Nurture content from owner playbooks (strategies, not only fixed scripts).
4. Channel physics separate from playbooks.
5. Optional Evolution bridge with prior-chat recall on first line.

---

## 3. Data model (normative)

### 3.1 Org vocabulary tables (new)

Create org-scoped vocab (names indicative — adjust to repo naming conventions but keep semantics):

**`nurture_segments`** (or `lead_segment_definitions`)

| Column | Type | Notes |
|--------|------|--------|
| id | uuid PK | |
| organization_id | uuid | cascade |
| slug | varchar | unique per org; stable key for playbooks |
| label | varchar | display |
| description | text null | classifier hint |
| sort_order | int | |
| is_active | bool | default true |
| created_at / updated_at | timestamptz | |

**`nurture_intents`** — same shape as segments (slug/label/description/active).

**`nurture_engagement_statuses`** — same shape; include optional `is_terminal` bool (e.g. closed/dead equivalents for nurture — still prefer pipeline Won/Lost as queue exit; document which wins in code comments).

**Indexes:** `(organization_id, slug)` unique; `(organization_id, is_active)`.

**Seed:** On org create **or** first visit to settings: empty lists + “Import starter template” button that inserts a **generic** retail/B2B-style set from a JSON file under `backend/.../nurture/starter-templates/`. No marble-specific required seed.

### 3.2 Lead columns (new on `leads`)

Add (via Drizzle generate — see migration rule):

| Column | Type | Rules |
|--------|------|--------|
| `segment_id` | uuid null → nurture_segments | **Sticky:** set if null; change only via explicit upgrade rules (see §4) |
| `intent_ids` | uuid[] or jsonb uuid[] | **Accumulate:** union; never wipe on reclassify |
| `engagement_status_id` | uuid null → statuses | **Live:** may change every classifier pass |
| `nurture_summary` | jsonb null | structured 3-line card — see §3.4 |
| `nfd_due_at` | timestamptz null | denormalized cache of next scheduled follow-up `due_at` (optional but recommended for UI/filters) |
| `nurture_delivery_state` | varchar/enum | e.g. `ok` \| `window_blocked` \| `bridged_evolution` \| `human_required` \| `none` |

Keep existing: `tags`, `stageId`, `aiMemory`, `assignedUserId`, `conversationId`.

**Do not** put segment/intent/status only inside `ai_memory` — first-class columns required for filter/index.

### 3.3 Indexes

- `leads (organization_id, segment_id)`
- `leads (organization_id, engagement_status_id)`
- `leads (organization_id, nfd_due_at)` where useful
- GIN on `intent_ids` if jsonb/array

### 3.4 `nurture_summary` shape (JSON)

```json
{
  "who": "string — segment label + short who",
  "wants": "string — top intents / interest",
  "stuck": "string — engagement status + why",
  "last_topic": "string — for Evolution bridge intro",
  "updated_at": "ISO-8601"
}
```

UI shows `who` / `wants` / `stuck`. Bridge uses `last_topic` (fallback: `aiMemory.summary` first sentence).

### 3.5 Existing types — do not break

`AiMemory` in `backend/src/core/database/schema/leads.ts` stays. You may **add optional** fields later; do not remove `summary`, `next_action`, `planned_message`, `followup_count`.

`lead_followups` remains source of scheduled work; `due_at` is the real NFD. `leads.nfd_due_at` is cache updated whenever scheduled follow-up created/cancelled/completed.

`followup_rules` (old trigger+template table) — **do not delete** in Phase 1. 1B playbooks are a **new** system; old rules can coexist. Do not silently migrate without user ask.

### 3.6 Org channel delivery settings (new)

Table e.g. `nurture_channel_settings` **one row per org** (or jsonb on org settings if pattern exists — prefer dedicated table for clarity):

| Field | Type | Default | Meaning |
|-------|------|---------|---------|
| session_keeper_enabled | bool | true | Lane A on 24h channels |
| session_keeper_max_touches | int | 3 | Max fast touches per open window |
| session_keeper_gap_minutes | int | 90 | Min gap between fast touches |
| window_closed_action | enum | `escalate_human` | see §6 |
| evolution_bridge_instance_id | uuid null | | WhatsApp Evolution instance for bridge |
| bridge_intro_template | text | see below | |
| playbook_enabled | bool | false until 1B | |

**Default bridge intro template:**

```text
Hi{% if name %} {{name}}{% endif %} — continuing our chat about {{last_topic}}. {{body}}
```

`window_closed_action` enum values (exact strings):

- `wait_for_customer`
- `template` (stub OK in 1A if templates not wired — then fallback escalate)
- `continue_on_evolution` (1B)
- `escalate_human`

### 3.7 Playbooks (1B only)

**`nurture_playbooks`**

| Column | Notes |
|--------|--------|
| id, organization_id | |
| segment_id | FK — one active playbook per segment per org (unique) |
| name | |
| is_active | |
| steps | jsonb array — see below |

**Step object:**

```json
{
  "id": "uuid",
  "order": 1,
  "after_silent_hours": 48,
  "match_engagement_status_slugs": ["waiting_reply"],
  "match_attempt_min": 0,
  "match_attempt_max": 2,
  "strategy": "soft_checkin",
  "strategy_config": {},
  "caption_hint": "optional owner hint for AI caption"
}
```

**Allowed `strategy` values (platform enum — do not add industry strategies):**

| strategy | Meaning |
|----------|---------|
| `soft_checkin` | Short text nudge asking a reply |
| `send_related_catalog` | Pick related catalog items from last interest signals |
| `share_link` | `strategy_config.url` required |
| `ask_meeting` | Ask to book call/meeting (generic wording; AI fills) |
| `custom_message` | `strategy_config.template` with `{{vars}}` |
| `assign_human` | Create human task / escalate; no customer spam |
| `session_keeper_cta` | Used by Lane A; short yes/no or choice CTA |

**`strategy_config` for `send_related_catalog`:**

```json
{
  "max_items": 3,
  "match_from": "last_interest",
  "fallback_strategy": "soft_checkin"
}
```

Interest signals: prefer existing extracted product fields / `aiMemory` / last outbound media metadata — **do not** invent a marble SKU matcher. If no catalog match → `fallback_strategy`.

---

## 4. Classifier (1A)

### 4.1 When to run

After inbound **customer** message is persisted and available to AI pipeline (same area as `AiAgentService` / memory extraction — pick **one** clear hook; document in code comment).

Do **not** run only on AI outbound (that drops human-paused threads).

### 4.2 Inputs

- Org vocab (active segments, intents, statuses) with labels + descriptions  
- Recent messages (cap e.g. last 20)  
- Current `segment_id`, `intent_ids`, `engagement_status_id`  
- Channel + phone country if used for AUTO rules  
- Optional org AUTO rules config (json): e.g. map non-+91 → segment slug `international` **only if that slug exists for org**

### 4.3 Output contract (validate in code)

```ts
{
  segmentSlug: string | null;      // must exist in org vocab or null
  intentSlugsToAdd: string[];      // only known slugs
  engagementStatusSlug: string | null;
  nurtureSummary: { who: string; wants: string; stuck: string; last_topic: string };
  segmentUpgrade: boolean;         // true only if proposing sticky change
  confidence: number;              // 0-1
}
```

Reject unknown slugs. Log and skip invalid fields; never write garbage FKs.

### 4.4 Apply rules

| Field | Rule |
|-------|------|
| Segment | If `segment_id` null and slug valid → set. If set → change **only** if `segmentUpgrade === true` **and** confidence ≥ 0.75 **and** slug ≠ current. Optional: allow manual override API later. |
| Intents | Union `intent_ids` with resolved IDs from `intentSlugsToAdd`. Cap list length (e.g. 20). |
| Engagement | Always update when slug valid. |
| Summary | Always refresh `nurture_summary`. |

### 4.5 Methods priority

1. **AUTO** metadata rules (org config)  
2. Keyword/fast path against vocab labels (optional)  
3. **LLM infer** with vocab list in prompt — “pick only from this list”  
4. **BOT ASKS** — only if segment still null after N messages (e.g. 3) and org enabled; one short qualifying question; map answer to segment. Do not ask every turn.

### 4.6 Files (indicative)

- New: `backend/src/modules/nurture/` (or under `followups`/`ai`) — `nurture-classifier.service.ts`, `nurture-vocab.service.ts`  
- Hook from existing inbound aggregation path in `ai-agent.service.ts` (or message ingest)  
- **Do not** put classifier-only logic inside Goal Engine evaluators

---

## 5. NFD invariant (1A)

### 5.1 Definition

**NFD** = `lead_followups.due_at` where `status = 'scheduled'` for that lead (at most one scheduled AI/nurture follow-up — enforce).

Also update `leads.nfd_due_at`.

### 5.2 Invariants

1. Lead is **live** if pipeline stage is not terminal Won/Lost (use existing stage name/flags the codebase already uses for stopping follow-ups — see `crm_followup_fixes/13_lost_won_stage_stops_followups.md` patterns).  
2. Live lead MUST have either:  
   - exactly one `scheduled` nurture/AI follow-up, **or**  
   - `nurture_delivery_state` in (`window_blocked`, `human_required`) with an open human/escalation task or explicit wait marker.  
3. Never leave live + `aiStatus=active` + silent + zero scheduled + state `ok` (that’s the cold-lead bug class).  
4. On customer inbound: cancel or complete stale AI chase follow-ups per existing cancel paths; then reschedule appropriately (or clear if human-owned).  
5. Safety cron (daily or hourly): find live leads violating (2) → schedule baseline soft_checkin **only if** messaging policy allows; else set `window_blocked` / escalate per settings.

### 5.3 Implementation notes

- Extend `FollowupsService.hasPendingFollowup` / schedule helpers.  
- Reuse `ColdLeadScannerService` / unconditional plan ideas in `docs/future-plans/unconditional-followup-and-timezone-plan.md` — align don’t duplicate conflicting crons.  
- When policy says cannot send, **do not** keep a `scheduled` job that will fail at send time — convert to blocked/escalate (see §6).

---

## 6. Channel delivery state machine (1A + 1B)

### 6.1 Extend `resolveMessagingPolicy`

File today: `backend/src/modules/followups/followup-lifecycle.service.ts`

**Replace binary** `AUTO_FOLLOWUP | ESCALATE` with richer decision (keep backward compat wrapper if needed):

| decision | When | Action |
|----------|------|--------|
| `AUTO_FOLLOWUP_FAST` | 24h channel, window **open**, session_keeper enabled, touches &lt; max | Send session_keeper CTA; schedule next fast gap or playbook |
| `AUTO_FOLLOWUP_PLAYBOOK` | Channel allows freeform (Evolution always; IG per existing; DT/Messenger if window open and not in fast-only mode) | 1A: soft message / existing generator; 1B: playbook step |
| `TEMPLATE` | window closed + setting `template` | Send approved template if implemented; else fallback |
| `CONTINUE_ON_EVOLUTION` | window closed + setting + instance configured (**1B**) | §7 |
| `SNOOZE_UNTIL_WINDOW` | setting `wait_for_customer` | Cancel send; state `window_blocked`; no ghost job |
| `ESCALATE_HUMAN` | default / fallback | Existing escalate path + category `window_closed` |

### 6.2 Provider rules (normative)

| Channel / provider | Window | Notes |
|--------------------|--------|--------|
| WhatsApp **Evolution** | none | AUTO playbook/fast per org; apply jitter/rate limits |
| WhatsApp **DoubleTick** | 24h from last **customer** msg | Open → fast/playbook; closed → settings action |
| **Messenger** | 24h from last customer msg | Same as DT |
| **Instagram** | follow existing code (currently more permissive) | Do not invent stricter rules without evidence |

**Never** apply DoubleTick 24h rules to Evolution instances.

### 6.3 Session keeper (Lane A) — 1A

- Only while window open on DT/Messenger (and only if enabled).  
- Message: short CTA that invites reply (`session_keeper_cta`).  
- Track touches in lead memory or small column `session_keeper_touch_count` reset when customer replies or window would reset.  
- Before window ends (~2h remaining): one last-chance CTA if under max touches.  
- On customer reply: reset fast lane; cancel pending fast FUs; resume normal cadence.

### 6.4 Worker pre-flight

In `FollowupsWorker` before send: call policy. If not AUTO_*: do not send freeform; branch to table above; log `aiRationale` / activity.

---

## 7. Evolution bridge (1B only)

### 7.1 Send path

When decision = `CONTINUE_ON_EVOLUTION`:

1. Resolve lead phone.  
2. Resolve Evolution instance from settings.  
3. Build message = bridge intro (`last_topic` from `nurture_summary`) + playbook/body.  
4. Send via Evolution outbound path (existing provider stack).  
5. Set `nurture_delivery_state = bridged_evolution`.  
6. Log activity with both channels referenced.  
7. Schedule next NFD on the **bridge** channel rules (Evolution).  
8. **Do not** also keep failing DT scheduled freeform.

### 7.2 Reply merge

When inbound arrives on Evolution for that phone+org:

- Attach to **existing** lead/conversation strategy already used for multi-channel if any; else link conversation to same `lead_id`.  
- **Forbidden:** creating a duplicate lead for the same org+phone.

### 7.3 Safety

- Respect Evolution rate limiter / jitter utilities already in followups.  
- Cap bridge sends per day per lead (e.g. 1–2) in settings.

---

## 8. Playbook resolve-on-fire (1B)

When sending `AUTO_FOLLOWUP_PLAYBOOK`:

1. Load lead `segment_id` — if null, use `soft_checkin` fallback (no playbook).  
2. Load active playbook for segment.  
3. Pick step by: silent hours since last customer msg, `followup_count` / attempt, engagement status slug.  
4. First matching step by `order`.  
5. Execute strategy (generate text/media).  
6. Still pass through §6 policy (bridge may wrap same body).  
7. Persist message log + increment attempt/count.

**Preview API (1B):** `POST /nurture/playbooks/preview` with `{ leadId, stepId? }` → returns rendered text + media ids + policy decision **without sending**.

---

## 9. APIs (minimum)

### Vocab (1A)

```
GET/POST   /v1/nurture/vocab/segments
PATCH/DELETE /v1/nurture/vocab/segments/:id
(same for intents, engagement-statuses)
POST /v1/nurture/vocab/import-starter  { templateId: "generic_retail" | "generic_b2b" }
```

### Lead taxonomy (1A)

```
GET /v1/leads/:id  — include segment, intents, engagementStatus, nurtureSummary, nfdDueAt, nurtureDeliveryState
GET /v1/leads?segmentId&engagementStatusId&intentId&nfdDueBefore&deliveryState  — filters
PATCH /v1/leads/:id/nurture — manual override (optional; admin only)
```

### Channel settings (1A)

```
GET/PUT /v1/nurture/channel-settings
```

### Playbooks (1B)

```
GET/POST /v1/nurture/playbooks
PUT/DELETE /v1/nurture/playbooks/:id
POST /v1/nurture/playbooks/preview
```

Auth/org scoping: same as other `/v1` routes.

---

## 10. UI (minimum screens)

### 1A

| Screen | Path (indicative) | Must show |
|--------|-------------------|-----------|
| Vocab settings | `/dashboard/business-rules/nurture-vocab` or settings subpage | CRUD segments/intents/statuses; import starter |
| Channel delivery | same section or `/dashboard/business-rules/nurture-channels` | All §3.6 fields; explain Evolution ≠ DT |
| Inbox + lead detail | existing pages | Badges + 3-line card (`who/wants/stuck`) + Next NFD + delivery state chip |
| Leads list filters | existing leads page | Filter segment / engagement / intent / delivery state |

### 1B

| Screen | Must show |
|--------|-----------|
| Follow-up Playbooks | Per segment editor: ordered steps, strategy select, strategy_config fields, Preview button |
| Do **not** replace old Follow-up Rules page blindly — add new nav item “Nurture Playbooks” |

**Copy in UI:** use generic examples (“e.g. Retail customer”, “e.g. ask for a call”) — fine. No requirement to mention stone/marble.

---

## 11. Files to touch / avoid

### Prefer extending

- `backend/src/modules/followups/**`  
- `backend/src/modules/followups/followup-lifecycle.service.ts`  
- `backend/src/modules/followups/workers/followups.worker.ts`  
- `backend/src/core/database/schema/leads.ts` (+ new nurture schema file)  
- `frontend/src/app/dashboard/business-rules/**`  
- Inbox/lead components that already show `aiMemory.summary`

### Avoid rewriting

- Goal Engine process DAG / `ProcessManagerService` (Phase 1 does not close deals)  
- `vision_doc` AI-BOS concepts  
- Replacing `followup_rules` wholesale  

---

## 12. Build order (agent checklist)

### 1A

- [ ] Schema vocab + lead columns + channel settings; `db:generate` + migrate  
- [ ] Vocab CRUD APIs + starter import  
- [ ] Classifier service + inbound hook + apply rules  
- [ ] UI badges + 3-line card + filters + vocab/channel settings UI  
- [ ] NFD invariant + safety scanner + `nfd_due_at` cache  
- [ ] Expand messaging policy + worker pre-flight + session keeper  
- [ ] Tests: sticky segment, intent accumulate, window closed does not freeform-send on DT  

### 1B (only if asked)

- [ ] Playbook schema + CRUD + UI  
- [ ] Resolve-on-fire + strategies  
- [ ] Evolution bridge + intro + reply merge  
- [ ] Preview API  
- [ ] Tests: bridge message contains last_topic; reply same lead_id  

---

## 13. Test cases (must pass)

1. **Sticky segment:** segment set to A; classifier returns B without upgrade flag → remains A.  
2. **Intent accumulate:** intents [price]; classifier adds demo → [price, demo].  
3. **Engagement live:** status updates every classify.  
4. **Unknown slug:** classifier returns `foo_bar` not in vocab → field not written; no crash.  
5. **NFD:** live lead without scheduled FU → scanner creates one **or** marks window_blocked.  
6. **DT window closed:** policy ≠ freeform send; no customer message via DT session API.  
7. **Evolution:** window irrelevant; send allowed with jitter path.  
8. **Won/Lost:** no new nurture FU scheduled.  
9. **1B bridge:** DT closed + continue_on_evolution → Evolution outbound includes `last_topic`; inbound Evolution maps to same lead.  
10. **No industry hardcode:** ripgrep CI or manual check — no `home_buyer` / `marble` / `factory` required branches in nurture module.

---

## 14. Definition of done

### 1A Done

- Org can define vocab; leads auto-fill taxonomy; UI shows card + NFD.  
- Cold “forgotten” live leads eliminated or explicitly `window_blocked`/`human_required`.  
- DT/Messenger session keeper works only while window open.  
- No Phase 2/3 scope landed.  
- Migrations journal-safe.

### 1B Done

- Playbooks per segment drive send content.  
- Evolution bridge optional path works with recall intro + same-lead replies.  
- Still one playbook per segment (not per channel).

---

## 15. Out of scope (do not implement here)

- AI closer / remove handoff-after-qualify → Phase 2  
- Agent “My work” OS / full owner quantity command center → Phase 3  
- AI Secretary / org-wide goals → Phase 4 / vision_doc  
- Meta template library full UX (stub + escalate OK in 1A)  
- Rewriting Goal Engine  

---

## 16. Prompt blurb for cheap agents (copy-paste)

```text
Implement Phase 1A only from:
crm next level version/phase1_nurture_foundation_plan.md

Follow §0 anti-drift rules exactly.
Business-agnostic: no industry hardcoding.
Reuse followups + FollowupLifecycleService; Evolution ≠ DoubleTick.
Schema via Drizzle generate (no orphan SQL).
Do not implement Phase 1B, 2, 3, or 4 unless I explicitly ask.
When unsure, prefer not sending / not duplicating leads, and ask.
```
