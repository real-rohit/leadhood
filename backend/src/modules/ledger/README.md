# Experience ledger (chat brain v3, package P1)

Neutral memory: what happened in each chat, before anyone interprets it. Spec:
`docs/ai/continuous-learning-memory-architecture-2026-11.md` §2.1. Nothing reads it at reply time yet.

## Store

- `conversation_events` (migration 0448 adds `actor_kind`, `actor_id`, `channel`, `source_ref`,
  `agent_version_id`, `turn_id`, `hash`, `dedupe_key`; old rows stay valid, every new column is nullable).
- Indexes: org + lead + time (existed), org + event type + time, turn id, unique org + dedupe key.
- **Append-only trigger** `conversation_events_guard`: UPDATE / DELETE / TRUNCATE fail. Allowed only:
  `SET LOCAL app.ledger_maint = 'on'` (the future archive job), an org delete cascading its rows away, and a
  hard-deleted lead or chat setting `lead_id` / `conversation_id` to NULL (nothing else may change).
- **Tombstone**: a hard-deleted lead leaves a `tombstone` event (trigger `leads_ledger_tombstone`).
- **Hash**: sha256 over the row content (`ledger-row.util.ts`), lead / chat links left out so the allowed
  NULL-ing does not look like tampering. The read side returns `hashOk`.

## Write path

`LedgerService.append(event, { tx? })` → `ledger_outbox` → `conversation_events`, then the outbox row is
deleted. With `tx` the event commits or rolls back with the caller's write; a crash between the two steps
leaves the row in the outbox and the drain job (every 15 s, off under `DISABLE_BACKGROUND_WORKERS`) delivers
it. Idempotent by `dedupe_key` (default `<type>:<sourceRef>`). Never throws into the caller.
Code without DI uses `appendLedgerEvent(db, e)` from `ledger-outbox.util.ts`.

Payloads hold ids and small scalars. Message text stays in `messages`; the event points at it.

## Flag

`organizations.settings.ledger.enabled` (default **off**, web control in Settings → AI memory →
Experience log, MCP `update_ledger_settings`).

- Off: only the pre-P1 types are written (`inbound_message`, `outbound_message`, `classification`,
  `gate_decision`, …) with **exactly the old payload** (`legacyPayload`).
- On: every type below, and message events hold references instead of the text.

## Event writers

| Event                           | Where                                                                                                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inbound_message`               | `ai-agent.service.ts` turn start (was an inline insert)                                                                                                  |
| `outbound_message`              | `inbox.service.ts` send (was an inline insert)                                                                                                           |
| `human_reply`                   | listener on `team.outbound_message`                                                                                                                      |
| `owner_correction`, `guard_hit` | `recordAiMistake` / `AiMistakesService.log` (points at `ai_mistakes`)                                                                                    |
| `tool_call`, `tool_result`      | reply loop in `ai-agent.service.ts` (name, args hash, ok / error)                                                                                        |
| `outcome`                       | listeners: `lead.stage_changed` (stage_changed / won / lost + activity row), `assistant.quote_sent` (proforma_sent), proforma accepted / rejected / paid |
| `handoff`, `takeover`           | listener on `assistant.lead_handoff` (bot / routing = handoff, manual / owner = takeover)                                                                |
| `tombstone`                     | DB trigger on lead hard delete                                                                                                                           |

`DomainEventsService` raises `ledger.domain_event` in-process for every moment, before its own
aiEmployeesV2 check, so outcomes are recorded while AI Employees are off.

## Retention

`settings.ledger.retentionMonths` (default 24, 6–120) and `archiveEnabled` (default off).
`LedgerArchiveService` is a **stub**: daily, for orgs with the archive on, it counts events past the cutoff
and logs them. It moves nothing. Preview: `GET /api/ledger/archive/preview`.

## Read side

- `GET /api/ledger/leads/:leadId/events?types=&actorKinds=&since=&until=&before=&limit=`
- `GET|PATCH /api/ledger/settings`
- MCP: `get_lead_ledger`, `get_ledger_settings`, `update_ledger_settings`; `get_lead_timeline` takes
  `includeLedger: true`.

Lead visibility is the lead page's rule (own team's leads); the org always comes from the session.

## Tests

- `ledger-row.util.spec.ts` (pure).
- `ledger.db.spec.ts` (needs `LEDGER_TEST_DATABASE_URL` or `MEMORY_TEST_DATABASE_URL` with 0448):
  append-only trigger, idempotency, outbox crash path, rollback, flag off / on, tenant isolation,
  listeners, mistakes, tombstone, settings.
