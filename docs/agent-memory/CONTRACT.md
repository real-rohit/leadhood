# Agent memory v2 + agent-led onboarding: contract (WS0)

Source of truth: `backend/src/modules/memory/contracts.ts`. This page explains it.

## Flags

| Flag (org module) | Default | Env kill-switch | What it gates |
|---|---|---|---|
| `agentMemoryV2` | **on** (owner 2026-11-11; `org-modules.registry.ts` `default: true`) | `AGENT_MEMORY_V2` | `memory/*` API, memory MCP tools, ingest/reflect jobs, adapters' shadow writes and live reads |
| `agentLedOnboarding` | off | `AGENT_LED_ONBOARDING` | `onboarding/agent/*` API, onboarding agent MCP tools, the chat panel (web + app) |

The module is on for every org that has not switched it off; the scheduler first copies each org's old
memory in (`settings.memory.backfilledAt`) and live reads start only after that copy.
With `agentMemoryV2` on, `organizations.settings.memory.mode` picks how far it goes:
`live` (default since 2026-11-11, owner: prompts read through recall and the write path runs) or `shadow`
(write only, prompts read the old stores).
`off` stops it without turning the module off. `settings.memory.customerFile` (default off) switches on the
chat brain v3 customer file and buyer-mind job (`modules/memory/customer-file/README.md`). Turning
`agentLedOnboarding` or the customer file on in prod needs the owner's go-ahead.

## Scopes and trust

| Scope | `scope_id` | Read by |
|---|---|---|
| `org` | org id | every surface (reply AI: trusted rows only) |
| `member` | user id | AI Agent, onboarding |
| `employee` | AI employee id | AI Employees v2 |
| `lead` | lead id | AI Agent, AI Employees, reply AI (always untrusted, as data) |
| `vendor` | vendor id | (reserved; vendor suite) |

The server builds scopes from the viewer (`scopesForSurface`), never from model output.
Trust comes from provenance only (`trustFor`): owner / staff / system → trusted; customer, vendor,
and AI-inferred lead/vendor facts → untrusted. Untrusted rows reach prompts wrapped as data.

## Facts

`memory_facts` rows are never overwritten in place for meaning changes: a contradicting fact
**supersedes** the old one (`valid_to`, `superseded_by`), so "was true until …" stays answerable.
Text edits bump `version` and write `memory_fact_versions`. A live fact with the same `slot_key`
in the same scope is superseded without an LLM call.

## AI operations

| Operation | Service route | Model by default |
|---|---|---|
| `memory_extract`, `memory_consolidate`, `memory_reflect` | `extraction` | the org's extraction route (Claude Haiku) |
| `onboarding_agent_turn` | `decisions` | the org's decisions route (Claude Haiku) |
| embeddings | always Gemini (`generateEmbedding`) | `gemini-embedding-2` |

All go through `AiCoreService` so the org spend cap applies. When the cap is hit, ingest stops
and the cursor keeps its place.

## Services (Nest)

| Service | Module | Exported |
|---|---|---|
| `MemoryStoreService` | `MemoryModule` | yes |
| `MemoryRecallService` | `MemoryModule` | yes |
| `MemoryIngestService` (mark dirty, run a scope) | `MemoryModule` | yes |
| `MemorySettingsService` (flag + mode per org) | `MemoryModule` | yes |
| `MemorySchedulerService` (debounced ingest, nightly reflect) | `MemoryModule` | no (off under `DISABLE_BACKGROUND_WORKERS`) |
| `OnboardingAgentService` | `OnboardingAgentModule` | yes |

`MemoryModule` imports only Database / Redis / Auth; `AiCoreService` is reached lazily through `ModuleRef`
(`strict: false`), and MCP reaches `MemoryService` the same way, so `McpModule` does not import `MemoryModule`.
`OnboardingAgentModule` imports `McpModule` (like `BrowserPlaybooksModule`) and calls tools with
`McpExecutorService.call` as the person, so every write passes the same role checks and v2 gate.

## Migrations

`0360_memory_facts` … `0365_onboarding_sessions` (all `IF NOT EXISTS`). No backfill migration: backfill is a
per-org action (`POST /memory/backfill`, `MemoryBackfillService`) run when an owner turns the flag on.

## API shapes shared by the parallel workstreams (fixed; change only here)

### Onboarding agent (WS5 backend, WS6 web, WS7 phone) — gated by `agentLedOnboarding`

`GET /api/onboarding/agent/session` → `OnboardingAgentView`
`POST /api/onboarding/agent/turn` body `{ text?: string, action?: { type: 'goto_step' | 'confirm' | 'cancel' | 'undo' | 'skip', step?: string, changeId?: string }, channel: 'web' | 'app' }` → `OnboardingAgentView`

```ts
type OnboardingAgentView = {
  sessionId: string;
  currentStep: string | null;            // step id from onboarding getStatus (company_profile, business_identity, ...)
  steps: { id: string; titleKey: string; title: string; done: boolean; fields: { key: string; label: string; value: string | null }[] }[];
  pendingConfirm: null | { step: string; field: string; before: string | null; after: string; changeId?: string };
  reply: null | { text: string; options?: { label: string; action: { type: string; step?: string } }[] }; // model reply follows the writer's language; fixed lines are i18n keys `webOnboarding.agent.*`
  transcript: { role: 'user' | 'agent'; text: string; at: string }[]; // last 40
  changes: { id: string; step: string; field: string; before: string | null; after: string | null; at: string; undone: boolean }[]; // last 20
};
```
Editable fields (code applies them, never the model): `company_profile.companyName`, `company_profile.timezone`,
`business_identity.{industry,description,targetAudience,toneOfVoice,agentIdentityName,agentPersona}` (written with
`update_business_identity` / onboarding service as the caller). Other steps are navigate / skip only. A change to a saved
value → `pendingConfirm`; confirm → write + `onboarding_changes` row + trusted org fact (slot `onboarding.<step>.<field>`).
API keys are never read from chat.

MCP tools (WS5): `get_onboarding_session`, `send_onboarding_message`, `update_onboarding_answer`, `goto_onboarding_step`,
`undo_onboarding_change`, `confirm_onboarding_change`.

### Memory (REST already on the branch: `backend/src/modules/memory/memory.controller.ts`) — gated by `agentMemoryV2`

MCP tools (WS5): `search_memory_facts`, `get_memory_fact_timeline`, `add_memory_fact`, `update_memory_fact`,
`delete_memory_fact`, `restore_memory_fact`, `forget_memory_about`, `get_memory_settings`, `update_memory_settings`,
`list_memory_blocks`, `update_memory_block` — all through `MemoryService` (same permissions as REST).

## Adapters (WS4) and erasure (WS8)

All three old memory paths reach memory v2 through `memory/adapters/memory-bridge.ts`: a plain class that
finds the memory services lazily via `ModuleRef` (`strict: false`), so no adapter module imports `MemoryModule`.
Every call is a quiet no-op unless `MemorySettingsService` allows it; nothing in the bridge throws into a turn.

| Surface | Writes (shadow + live) | Reads (live only) |
|---|---|---|
| AI Agent (`assistant-memory.service.ts`) | remember / forget / Brain page add, edit, delete, restore, clear, undo, evictions → member-scope facts with a legacy ref (`assistant_memory_items`); provenance: `owner_added`/`manager_added` → owner, `member_said` → staff, else self; lead link for customer items; summary → member `summary` block. A saved member turn → `markDirty(member, 'assistant_messages')`. | `forPromptNumbered(viewer, { query, leadId })`: org rules + summary + recall over org + member + the Focus lead (only if the member sees it), ~1,200 tokens; facts linked to a lead the member no longer sees are dropped. `[used: M#]` maps to fact ids; marking bumps the fact and its old row. |
| AI Employees v2 (`ai-employees/memory/memory.service.ts`) | add / update / trust / remove / restore → employee-scope facts (`ai_employee_memory` legacy ref); lead layer → lead scope, never trusted; trusted row → owner provenance; a trust or text change supersedes the mirrored fact; summary → employee `summary` block. | `forPrompt(org, employee, { leadId, query })`: recall over org + employee + the run's lead under `MEMORY_TOKEN_CAP`. The policy gate never reads memory (spec-checked). |
| Customer reply AI (`ai-agent.service.ts`) | Every inbound burst on a conversation with an open lead → `markDirty(lead, 'messages')`. | `[REMEMBERED NOTES]` after the known-context block: trusted org facts only (`orgTrustedOnly`), lead facts and blocks always inside `<untrusted_memory>`, no `[used]` refs; the profile / form values win (826eb0003). ~400 tokens. |

Stored text can never open or close `<untrusted_memory>` (tags are stripped when formatting).

Erasure: `ErasureService.eraseLead` also deletes the lead's memory scope (facts → versions + links cascade,
blocks, cursors) and every memory link to the lead from other scopes. The nightly sweep also finds leads that are
only left in `memory_facts` / `memory_links`, and `sweepMemoryMembers` erases the member scope of people who are no
longer members. Org deletion cascades on `organization_id`. Backfill (`MemoryBackfillService`) uses the same mapping
(`memory/adapters/legacy-map.ts`).
