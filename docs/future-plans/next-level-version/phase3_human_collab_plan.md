# Phase 3 — Real AI ↔ Human Collaboration + Open-Lead Follow-Up Recovery

**Status:** **Phase 3 complete** (3N P0–P2 + 3A + 3B minimal) — enable backfill in staging via `FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED=true`  
**Depends on:** Phase 1 tags + NFD + playbooks + safety net / Evolution bridge; Phase 2 `salesMode` / closing; existing Action Card + inbox chat + `ColdLeadScannerService` / `FollowupsWorker`  
**Constraint:** Business-agnostic. No industry-specific scripts in core.

Related: [ROADMAP.md](./ROADMAP.md) · [phase1_nurture_foundation_plan.md](./phase1_nurture_foundation_plan.md) · [phase2_ai_selling_plan.md](./phase2_ai_selling_plan.md) · [phase4_ai_bos_plan.md](./phase4_ai_bos_plan.md) · also reference `crm_followup_fixes/01_followup_chain_breaks_after_send.md`, `04_no_cold_lead_safety_net_cron.md`

**Audience:** Coding agent — follow this doc literally. Do not invent a new “card OS” or replace chat.

---

## AGENT BOOT (READ FIRST)

### One-sentence truth

> Phase 3 = (1) **real collab** on the same chat/Action Card when humans are needed, and (2) **fix the silent open-lead hole** so every non-terminal lead keeps a next follow-up / NFD — safety net rows alone are not enough.

### What Phase 3 is NOT

| Myth | Reality |
|------|---------|
| “Build a new Action Card product / redesign chat” | **Keep** inbox chat and Action Card shell as they look today |
| “My work queue = collaboration” | Queue alone is **3B**. **3A** is assist + note + fewer tasks |
| “AI + human co-edit every goal node” | Soft path stays AI (Phase 2). Human enters on **allowlisted triggers** |
| “Remove Add Note from modal” | **Must keep / strengthen** — call → note → AI informed |
| “Phase 4 dynamic ownership OS” | That stays **Phase 4**. Here: three practical modes only |
| “Phase 1 already keeps all open leads warm” | **False in prod** — see **§9 (3N)**. Phase 3 owns the recovery |

### Slices

| Slice | Name | Ships | Default |
|-------|------|-------|---------|
| **3N** | Open-lead follow-up recovery (NFD / chain / safety net) | Never-empty NFD for eligible leads; stop auto-heal cancel; chain after send/skip; controlled backfill; window→bridge; owner KPI | **YES — ship with / parallel to 3A** (business P0) |
| **3A** | Real collab (assist + note + triage) | Trigger allowlist (fewer tasks); Action Card content contract; note → AI memory; return-to-AI / snooze clarity | **YES** |
| **3B** | Agent queue + owner quantity | “My work” / priority rail; owner quantity panels; bulk reassign/nudge | After 3A (+ prefer after 3N P0 so queue isn’t flooded with false cold noise) |

**Order preference:** Implement **3N P0** first or in parallel with 3A. Do **not** start 3B until 3A acceptance passes unless user says `do 3B` / `full Phase 3`. User may say `do 3N only` or `do 3A+3N`.

---

## 0. Anti-drift (NORMATIVE)

### MUST

1. **Preserve UX shell:** conversation chat stays the primary thread view; Action Card keeps current open/modal pattern (polish content, don’t replace with a new app).
2. **Always keep Add Note** (or equivalent) on Action Card / collab surface so an agent who spoke on a **call** (or offline) can inform the AI.
3. Notes from agents must become **usable AI context** on next turn (lead note + runtime/memory path — reuse existing note/activity rails; do not invent a parallel store without need).
4. **Fewer human tasks:** create/assign human tasks only on allowlisted triggers (see §2). Soft closing + nurture must not spam agents.
5. Soft path remains Phase 2 AI (`salesMode=closing` / `nurturing`). Phase 3 does not re-introduce “every qualify → human task”.
6. Reuse: Action Card service, escalation / `human_owned_follow_up` tasks, pause/resume AI, `nurture_summary`, round-robin assignment, **existing** `ColdLeadScannerService`, `FollowupsWorker`, `FollowupLifecycleService.resolveMessagingPolicy`.
7. Business-agnostic guidance copy; org configures via process/goals/playbooks.
8. **Eligible open leads** (not Won/Lost, not blocked, not deleted) must not sit with **no scheduled follow-up and no future `nfd_due_at`** for long — 3N enforces this with caps/jitter (WhatsApp-safe).
9. On follow-up **send**, **skip/irrelevant**, or **window-closed bridge**: either schedule next FU + set NFD, or explicit terminal (Lost / human_required) — never “complete and forget”.

### MUST NOT

1. Do **not** redesign chat into a card-only inbox.
2. Do **not** remove note-from-agent → AI bridge.
3. Do **not** implement Phase 4 entity-agnostic Goal Engine / Secretary / org scheduler.
4. Do **not** let LLM set pipeline stage / permissions / ownership without deterministic actions.
5. Do **not** create **human** tasks for every Future outcome or every nurture ping.
6. Do **not** require agents to re-type full history — summary + last customer message + active goal is enough on the card.
7. Do **not** “fix” stuck scheduled FUs by **only cancelling** them (`Auto-healed: stuck…`) without re-enqueue — that destroys chase.
8. Do **not** mark follow-up `completed` as “Irrelevant…” and return without scheduling the next touch (unless terminal policy applies).
9. Do **not** blast all historical leads in one hour — respect daily caps + jitter ([crm_followup_fixes/11](../crm_followup_fixes/11_whatsapp_safe_dispatch_jitter.md)).
10. Do **not** put industry marble/stone copy in Nest branches — generators/playbooks stay org-configured.

---

## 1. Problem

### Collab (3A/3B)

1. Agents get **too many** tasks / escalations; most soft work should stay with AI (Phase 2) + nurture.  
2. When a human *is* needed, they still hunt context: what happened, what to say, what AI should do next.  
3. Real sales often happens on a **phone call** — if that never reaches AI, closing/nurture continues blind → sinkhole.  
4. Old Phase 3 naming (“collab”) sounded like co-selling OS; delivery was only “queue” — mismatch.

### Silent open book (3N) — measured on prod (Shree Ram Stone, ~2026-07-17)

| Fact | Approx |
|------|--------|
| Eligible open (not Won/Lost, not deleted, not blocked) | ~2540 |
| With `nfd_due_at` | ~49 (~1.5% of all leads) |
| With scheduled FU | ~39 |
| Eligible + no NFD + no scheduled FU | ~2491 |
| Cold-scanner query match *right now* | ~2065 |
| Safety net rows exist, but chase fails | Many cancelled / “irrelevant” / auto-healed |

**Why Phase 1 didn’t finish this:** never-empty NFD was not backfilled on the whole open book; playbooks need tags (mostly missing); safety net is a **capped 09:00 drip**, not a guarantee; after FU ends, NFD often clears and **nothing schedules next**; auto-heal **cancels** overdue scheduled FUs; AI “Irrelevant” completes without chain.

**Symptom owners feel:** “Bahut safety net bana diye, leads silent so rahi hain.”

---

## 2. Collaboration model (3A)

### Modes (practical — not Phase 4 OS)

| Mode | Who drives | When |
|------|------------|------|
| **AI owns** | AI under active goals / nurture | Soft close, soft nurture — **no** agent task |
| **Human assists** | Agent decides; AI/system executes where possible | Allowlisted pause/escalate — Action Card open |
| **Human owns thread** | Agent; AI silent until return-to-AI | Angry, complex, explicit human request |

### Trigger allowlist (create / surface task or Action Card)

Only these (extend only with user ask):

- Customer reply while AI paused  
- Hot (or org equivalent engagement) + due / stuck  
- Visit / meeting / call day (scheduled next step)  
- Approval needed / over-cap negotiation  
- Window-blocked needing human bridge  
- AI soft-stuck on an **active** closing/qualify goal after retries  
- Explicit escalate / customer asked for human  

**Not** triggers: qualify complete with `start_closing_process`, routine nurture send, Future outcome alone, Won/Lost terminal (pause is enough unless owner policy says otherwise).

### Action Card content contract (same modal — improve body)

Keep current chat + modal chrome. Inside the card/modal, agents must see:

1. **What happened** — short: `nurture_summary` (or equivalent) + why this card exists + active goal / `salesMode` if useful  
2. **AI suggests** — recommended next move + draft reply when a WhatsApp reply is the action  
3. **Agent should** — one primary action (send/edit reply, call, approve, snooze, return to AI)  
4. **Add note** — **required capability**: after a call / offline talk, agent writes what was decided so AI can continue  

Optional polish (do not block 3A): one-tap “Approve draft → send” if send path already exists.

### Note → AI bridge (critical)

```
Agent on call with customer
  → opens same Action Card / lead note UI
  → writes note (what customer said / decided)
  → save
  → AI next inbound/outbound turn reads note (and/or extracted update path)
```

Acceptance: after note, playground or staging lead must show AI using that context (not ignoring it). Prefer existing `lead_notes` / activities / memory merge — document the chosen path in code comments.

### Collaboration rules

- While human assists/owns: bot silent chase pauses (existing pause semantics).  
- **Snooze** ≠ delete task.  
- **Done / resolve** → clear or complete task + update NFD as today.  
- **Return to AI** → `aiStatus=active`, clear human-owned hold where safe; keep `salesMode` (closing/nurturing) coherent with Phase 2.  
- Call-only resolution without WhatsApp reply is valid **if** a note was added (or explicit “no update” ack — prefer requiring note when outcome changed).

---

## 3. What ships

### 3N — Open-lead follow-up recovery (detail in §9)

- P0: re-enqueue instead of cancel-heal; chain after send **and** after irrelevant/skip; NFD set whenever a next FU exists.  
- P1: eligible-lead backfill job + safer multi-wave / cap; untagged → default playbook path.  
- P2: window-closed → Evolution bridge consistently; owner KPI `eligible_silent_no_pipeline`.

### 3A — Real collab

- Trigger allowlist wired so soft Phase 2 paths do not flood tasks.  
- Action Card body meets content contract above; **Add Note remains**.  
- Note → AI context path verified.  
- Clear resume / return-to-AI / snooze behavior on existing surfaces.  
- Closing-aware one-liner on card when `salesMode=closing` (active goal name + stuck reason if any).

### 3B — Queue + owner lens (after 3A)

- Agent: “My work” / inbox priority rail (not browse-all) — still opens **same** chat / Action Card.  
- Notify: existing escalation reminders / push / WhatsApp-to-agent patterns — reuse.  
- Owner: quantity panels — leads in / qualified / junk; follow-ups due/done/pending; status × segment × intent; reply rate; agent activity; pending → 0 target where channel allows; window-blocked separate; **include 3N KPI** (`eligible_silent_no_pipeline`, safety-net cancel reasons).  
- Filters → bulk reassign / nudge.  
- Audit: who acted, what was sent, snooze history (extend existing).

---

## 4. UI rules

| Surface | Rule |
|---------|------|
| Inbox chat | **Looks as today** — primary place to read the thread |
| Action Card modal / page | **Same open pattern**; improve clarity + keep note |
| Tasks page | Fewer rows; each row opens Action Card / conversation — not a parallel product |
| Lead detail | Badges from Phase 2 (`salesMode`) stay; notes visible |
| Follow-ups / monitor | Surface silent-no-pipeline + chain-broke (extend existing monitor if present) |

Do **not** ship a greenfield “card OS” that replaces chat.

---

## 5. Backend (prefer extend)

### Collab (3A)

- `action-card.service.ts` + existing guidance / deadlock helpers  
- `escalation-task.service.ts` / `human_owned_follow_up` — tighten **when** tasks are created (allowlist)  
- Note write path → runtime/memory consumption on next AI turn  
- Pause / resume / return-to-AI already in inbox — wire consistently with Phase 2 `human_owned`  
- Assignment: reuse round-robin / least-loaded  

### Nurture recovery (3N) — primary files

- `backend/src/modules/followups/cold-lead-scanner.service.ts` — **stop cancel-only auto-heal**; re-enqueue / refresh `due_at` + BullMQ  
- `backend/src/modules/followups/workers/followups.worker.ts` — harden `scheduleNextFollowup` after **successful send** and after **Irrelevant / should_send=false** (non-terminal)  
- `backend/src/modules/followups/followups.service.ts` + lifecycle — NFD cache always tracks next scheduled `due_at`  
- `backend/src/modules/followups/followup-lifecycle.service.ts` — window closed → `CONTINUE_ON_EVOLUTION` / bridge FU, not dead-end cancel where bridge configured  
- `backend/src/modules/followups/utils/followup-dispatch.util.ts` — backoff + jitter  
- Optional new: `open-lead-nfd-backfill.service.ts` (or method on cold scanner) for eligible backlog  
- Monitor: `followups-monitor.service.ts` — KPI for eligible silent  

Migrations: only if required; prefer existing `lead_followups` + `leads.nfd_due_at`. Follow drizzle rules if schema changes.

---

## 6. Out of scope (Phase 3)

- Entity-agnostic goals (shipment, warehouse, HR) — **Phase 4**  
- AI Secretary / Chief of Staff / multi-agent org scheduler — **Phase 4**  
- Per-goal dynamic ownership engine as a platform — **Phase 4** (3A only uses the three modes above)  
- Replacing dashboards entirely  
- Rewriting Goal Engine  
- Uncapped instant blast of all ~2k cold leads in one run  
- Industry-specific close/nurture scripts in core Nest  

---

## 7. Success checks

### 3N

- [x] Overdue `scheduled` FU is **re-enqueued** (or due refreshed), not mass-cancelled as “Auto-healed” without replacement.  
- [x] After send **or** irrelevant-skip (non-terminal): next FU exists **or** explicit Lost / human_required; `nfd_due_at` set when next FU exists.  
- [x] Eligible open leads without pipeline shrink week-over-week under daily caps (owner KPI).  
- [x] Window-closed + Evolution configured → bridge FU path, not silent death.  
- [x] Safety net / backfill still respect instance AI mode, Won/Lost, blocked, deleted, jitter caps.

### 3A

- [x] Soft closing / nurture does **not** create a human task by default.  
- [x] Allowlisted triggers still create/open Action Card with **what happened + AI suggest + agent action**.  
- [x] **Add Note** works; after a call-style note, AI uses that context on a later turn.  
- [x] Chat UI remains the familiar thread; no forced new shell.  
- [x] Return to AI / snooze / resolve behave predictably with Phase 2 modes.

### 3B

- [x] Agents can start from a short queue, not only “search leads”.  
- [x] Every remaining human task has summary + reason + due.  
- [x] Owner sees quantity health (pending / blocked) daily + silent-no-pipeline.

---

## 8. Relationship to Phase 1 / 2 / 4

```
Phase 1: tags + playbooks + safety net (incomplete coverage in prod)
Phase 2: AI sells soft path → fewer mandatory handoffs
Phase 3N: make open-lead chase actually continuous (NFD + chain + backfill)
Phase 3A: when human needed → clear assist + note bridge (same chat/card)
Phase 3B: queue + owner quantity
Phase 4: org-wide OS / dynamic ownership / non-lead entities (exploratory)
```

Phase 2 reduces **handoff volume**. **3N** reduces **silent sinkholes**. **3A** makes remaining human touches **meaningful**. Phase 4 generalizes coordination beyond sales CRM.

---

## 9. Slice 3N — Open-lead follow-up recovery (DETAIL)

### 9.1 Eligible lead definition (NORMATIVE)

A lead is **eligible for automated chase** when **all** are true:

- `leads.deleted_at IS NULL`  
- Conversation not **blocked** (`conversations.blocked_at IS NULL`)  
- Stage is **not** Won/Lost (case-insensitive name match; reuse existing stage helpers)  
- Prefer: has `conversation_id`  

**Out of automated chase** (do not spam): Won, Lost, blocked, deleted.  
**Paused / escalated / human_owned:** do **not** use the cold “AI active” safety-net path; human/Action Card paths own those (3A allowlist). Optional later: schedule human_owned_follow_up — only if user asks.

### 9.2 Prod failure modes (fix these — do not debate)

| ID | Failure | Evidence / mechanism | Fix class |
|----|---------|----------------------|-----------|
| F1 | **Auto-heal cancel** | `ColdLeadScannerService` sets `cancelled` + `Auto-healed: stuck in scheduled state past due` when `due_at < now()-1h` | **P0** — re-enqueue / refresh due + queue job |
| F2 | **Chain break** | FU `completed` → `nfd_due_at` null, no next `scheduled` | **P0** — `scheduleNextFollowup` always (backoff) |
| F3 | **Irrelevant complete** | Worker: `should_send=false` → status `completed`, outcome `Irrelevant…`, **return** with no next FU | **P0** — still schedule next (or terminal) |
| F4 | **Window dead-end** | Cancel `24hr DoubleTick window closed…` without bridge FU | **P1/P2** — `CONTINUE_ON_EVOLUTION` when org configured |
| F5 | **Backlog vs drip** | ~2k cold matches; cron ~09:00 + daily cap → weeks of lag | **P1** — backfill job + optional multi-wave hours |
| F6 | **Untagged playbooks** | Playbooks on but few `segment_id` / engagement → ladder never starts | **P1** — default segment / generic playbook for untagged eligible |
| F7 | **NFD only on bridge subset** | Most `nfd_due_at` tied to Evolution bridge FUs, not whole book | **P1** — backfill sets NFD for any new scheduled FU |

### 9.3 P0 — must ship before claiming “follow-ups work”

#### P0.1 Replace cancel-only auto-heal

**File:** `cold-lead-scanner.service.ts` (top of `scanColdLeads`).

**Wrong (today):** `UPDATE … status='cancelled', outcome='Auto-healed…' WHERE scheduled AND due_at < now()-1h`.

**Right:**

1. Select overdue scheduled FUs (cap per run).  
2. For each: if BullMQ job missing/stale → **re-add job** with delay from `max(due_at, now()+jitter)` OR bump `due_at` slightly and enqueue.  
3. Log `requeued` count.  
4. Only cancel if lead became ineligible (Won/Lost/blocked/deleted) or instance AI disabled/passive and no bridge path.

#### P0.2 Chain after successful send

**File:** `followups.worker.ts` (after mark completed + memory update).

Already partially present — **verify and harden**:

1. If last customer message still absent / silence holds → `scheduleNextFollowup`.  
2. Backoff from `followup-dispatch.util` (24h / 48h / 72h / 5d + jitter).  
3. If `followup_count >= 5` (or org cap) → existing auto-lost / pause path — do not infinite chase.  
4. Always refresh `leads.nfd_due_at` to next scheduled `due_at` (or null only when terminal / no next).

#### P0.3 Chain after Irrelevant / should_send=false

**File:** same worker, context-evaluation branch (~“Irrelevant based on recent chat context”).

**Wrong:** complete FU and `return`.  
**Right:** treat as “touch skipped” → still `scheduleNextFollowup` with backoff (same as after send), unless evaluator reason is terminal (document allowlist of terminal reasons). Optional: shorter backoff for skip vs send.

#### P0.4 NFD invariant helper

Small pure helper (e.g. in followups service):

```ts
// Pseudocode — keep next due in sync whenever schedule/cancel/complete changes stack
async function syncLeadNfd(leadId): Promise<void> {
  const next = await earliestScheduledFollowup(leadId);
  await updateLead(leadId, { nfdDueAt: next?.dueAt ?? null });
}
```

Call from: create FU, complete, cancel, snooze, worker chain, backfill.

### 9.4 P1 — coverage for the open book (periodic lead-by-lead backfill)

**Product requirement (local-first):** Do **not** rely on a one-shot dump of all leads. Ship a **periodic scanner** that walks the open book **lead-by-lead** (cursor + small batch), and for each eligible lead repairs:

1. **Tags / nurture fields** — if `segment_id` / engagement / `nurture_summary` missing → call existing `NurtureClassifierService.classifyInbound`  
2. **NFD** — always `FollowupsService.refreshNfdCache(leadId)`  
3. **Follow-up** — if AI-active, not escalated, no `scheduled` FU, silent ≥48h, last msg not customer → create jittered AI FU (or Evolution bridge FU when policy says so)

**Service:** `backend/src/modules/followups/open-lead-backfill.service.ts` (`OpenLeadBackfillService`)

| Concern | Behavior |
|---------|----------|
| Cron | BullMQ repeatable `open-lead-backfill` every **20 min** (no-op unless enabled) |
| Batch | `FOLLOWUP_OPEN_LEAD_BACKFILL_BATCH` (default **25**) per org per wave |
| Cursor | In-memory per-org `created_at` cursor — next wave continues; wraps when batch empty |
| Eligible | Not deleted/blocked/Won/Lost; needs tag **or** missing NFD **or** no scheduled FU |
| FU schedule | Same silence / AI-active gates as safety net; respects messaging policy + instance AI mode |
| Local test | Manual: `POST /v1/followups/monitor/open-lead-backfill/run` `{ dryRun, batchSize, forceRun }` (owner/admin; not agent) |
| Prod safety | `FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED` default **`false`** — enable only after local/staging proof |

**Local test flow (before any prod deploy):**

```
1. Sync/copy DB or use staging data locally
2. backend .env: FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED=true
3. POST .../open-lead-backfill/run { "dryRun": true, "batchSize": 10 }
4. Inspect JSON perLead (tagged / nfdSynced / followupScheduled / skippedReason)
5. POST again { "dryRun": false, "batchSize": 10 } on a small batch
6. Verify lead_followups + leads.nfd_due_at + segment/summary
7. Let cron run overnight locally; confirm cursor progresses and silent pool shrinks
```

**Env:**

| Flag | Default | Meaning |
|------|---------|---------|
| `FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED` | `false` | Cron actually repairs |
| `FOLLOWUP_OPEN_LEAD_BACKFILL_BATCH` | `25` | Leads per org per wave |

#### P1.1 (implemented skeleton) Eligible open-lead backfill job

See service above — replaces the older “one SQL LIMIT daily_cap only” sketch with **continuous lead-by-lead repair** including tags.

#### P1.2 Safety net schedule waves

Keep 09:00 org timezone safety net; backfill cron is the progressive coverage layer (every 20 min when enabled).

#### P1.3 Untagged → default nurture path

Backfill **classifies** untagged leads first so playbooks can resolve later. Optional sticky org default segment remains a follow-up if classifier returns null often.

### 9.5 P2 — channel + owner visibility

#### P2.1 Window closed

When `resolveMessagingPolicy` says template/human/window closed:

- If org has Evolution bridge → schedule **bridge FU** (existing subject patterns), set `nurture_delivery_state` appropriately.  
- Else → snooze with explicit NFD **or** human_required task (3A allowlist: window-blocked) — **not** silent cancel with null NFD.

#### P2.2 Owner KPI

Expose (API + 3B panel later):

- `eligible_open`  
- `eligible_silent_no_pipeline` (no scheduled FU, no future NFD)  
- `safety_net_cancelled_auto_heal` (should trend → 0)  
- `chain_broke` (completed FU, silent 24h+, no scheduled) — reuse monitor buckets if present  

### 9.6 Caps, flags, WhatsApp safety

| Env / setting | Purpose | Default suggestion |
|---------------|---------|-------------------|
| `FOLLOWUP_SAFETY_NET_ENABLED` | Existing | keep |
| `FOLLOWUP_SAFETY_NET_DAILY_CAP` | Existing drip | keep (e.g. 50–200) |
| `FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED` | Periodic tag+NFD+FU repair cron | **false** (local/staging on) |
| `FOLLOWUP_OPEN_LEAD_BACKFILL_BATCH` | Leads per org per 20-min wave | 25 |
| Jitter | Existing utils | mandatory on all auto creates |

Always skip: `aiMode` passive/disabled instances (unless bridge path). Always call `resolveMessagingPolicy` before send.

### 9.7 Acceptance tests (3N)

1. Seed scheduled FU with `due_at` 2h ago, no worker job → scanner run → **still scheduled** (new due/job), **not** cancelled auto-heal.  
2. Process FU send success + customer silent → **new** scheduled FU + `nfd_due_at` set.  
3. Process FU with `should_send=false` → completed/skipped **and** next scheduled FU exists.  
4. Eligible lead, no FU, 48h silent, AI active → backfill/safety net creates one FU (dry-run logs first).  
5. Won/Lost/blocked/deleted → never get backfill.  
6. Cap: creating 1000 matches schedules ≤ cap.  
7. Prod smoke after deploy: `eligible_silent_no_pipeline` decreases over 3–7 days; auto-heal cancel count near zero.

### 9.8 Implementation order for agents

```
3N.P0.1 auto-heal → requeue
3N.P0.3 irrelevant → chain
3N.P0.2 send → chain (verify)
3N.P0.4 syncLeadNfd everywhere
--- stop: paste acceptance results ---
3N.P1.1 backfill job
3N.P1.2 optional second wave
3N.P1.3 default segment/playbook
3N.P2.1 window → bridge
3N.P2.2 KPI
```

Do **not** enable large backfill caps until P0 acceptance passes on staging/prod sample.

### 9.9 Explicit non-goals for 3N

- Replacing playbooks with a second nurture engine  
- Human task per safety-net send  
- Phase 2 closing process required for chase (chase is independent; closing still Phase 2 settings)  
- Instant full-book send  

---

## 10. How to ask the coding agent

| User says | Agent does |
|-----------|------------|
| `do 3N` / `do 3N P0` | Only §9 P0 (+ tests) |
| `do 3A` | Only collab §2–§3A |
| `do 3A+3N` / `Phase 3` | 3N P0 then 3A (or parallel if safe) |
| `do 3B` | Only after 3A checklist |
| `full Phase 3` | 3N P0→P1, 3A, then 3B |

When unclear whether something is collab vs chase: **chase = 3N**, **human UI/task = 3A/3B**.
