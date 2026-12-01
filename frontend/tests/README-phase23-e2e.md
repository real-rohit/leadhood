# Phase 2–3 E2E smokes (Playwright)

Deterministic smoke suite for Phase 2 (closing / salesMode / soft Pause AI) and Phase 3 (Action Card, My Work, open-lead backfill). **Does not** drive the LLM through a full chat — that stays in Jest unit/integration tests.

## Prerequisites

1. Postgres on `localhost:5433` (or set `E2E_DATABASE_URL`)
2. API on `http://127.0.0.1:4000` (or `E2E_API_URL`)
3. Frontend on `http://127.0.0.1:3000` (or `E2E_WEB_URL`) — required for UI smoke file
4. **Valid login** — after a prod DB sync, default credentials will **not** work. Export real ones:

```bash
export E2E_EMAIL='your@email.com'
export E2E_PASSWORD='your-password'
```

```bash
# once
cd frontend && npm run test:e2e:install

# backend unit gate (no FE / no login needed) — run this before prod push
cd backend && npm run test:phase23

# Playwright Phase 2–3 (API + UI)
cd frontend && npm run test:e2e:phase23
```

## What it covers

| Spec | Checks |
|------|--------|
| `phase2-closing.api.spec.ts` | `start_closing_process` settings persist; inbox `salesMode=closing`; Pause AI sets `aiAutoResumeAt`; legacy handoff setting |
| `phase3-collab.api.spec.ts` | Tasks API; Action Card + note; open-lead backfill dry-run; escalations counts |
| `phase2-3-ui.smoke.spec.ts` | Process settings option visible; Closing badge; Pause auto-resume UI; Tasks page loads |

## Env

| Var | Default |
|-----|---------|
| `E2E_API_URL` | `http://127.0.0.1:4000/api` |
| `E2E_WEB_URL` | `http://127.0.0.1:3000` |
| `E2E_DATABASE_URL` | `postgresql://postgres:postgres@localhost:5433/whatsapp_crm` |
| `E2E_EMAIL` | `harshit@gmail.com` (override required on synced DBs) |
| `E2E_PASSWORD` | `123456` (override required on synced DBs) |

## Prod gate recommendation

1. `cd backend && npm run test:phase23` — must pass
2. With staging API/FE up: `cd frontend && E2E_EMAIL=... E2E_PASSWORD=... npm run test:e2e:phase23`
