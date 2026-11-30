# AI reply smoke suite and backend CI (R10)

Two safety nets in front of the one-minute auto-deploy from `master`.

## 1. Backend tests in CI

> Removed 2026-11-18 to save GitHub Actions budget (owner). Run the specs locally or in a
> cloud session; the notes below describe the old workflow.

`.github/workflows/backend-tests.yml` runs on every pull request and every push to `master`
that touches `backend/**`:

- `npx tsc --noEmit -p tsconfig.json`
- `npx jest --watchman=false --ci --maxWorkers=2` with `LC_ALL=C`
- Postgres 16 (port 5433) and Redis 7 as job services, env loaded from `backend/.env.example`
  (the specs never need real keys), `node_modules` cached by the lock file hash.

The workflow is informative: it does not block a deploy. Making it a required status check
on `master` is a repository-settings decision for the owner. The DB-backed specs that read
`*_TEST_DATABASE_URL` / `PG_TEST_BIN` still skip in CI exactly as they skip locally without
those variables; wiring them to the service containers is a later step.

## 2. Scripted smoke suite

`backend/src/scripts/ai-smoke.ts` replays ten fixed customer conversations through the real
reply engine (webhook queue -> message pipeline -> `AiAgentService`) of a local backend and
checks every bot reply. The model is replaced by a deterministic stub, so the run is repeatable,
costs nothing, and only the engine around the model is under test: prompt assembly, tool loop,
validators, language resolution, sending.

### Fake provider

`backend/src/modules/ai/providers/fake.provider.ts`, switched on only by
`AI_FAKE_PROVIDER=true` when `NODE_ENV` is not `production` (`AiCoreService.getProvider`
short-circuits before reading org settings). Behaviour:

- price question + `search_products` offered -> one `search_products` call first, then a
  reply that quotes a figure only if the tool result carried one;
- any other turn -> a short reply in the customer's script (Hinglish / Devanagari / English,
  via `inferLanguageFromText`);
- `generateStructured` -> a value built from the JSON schema (defaults, first enum entry,
  empty containers), so validators and classifiers get a well-formed answer;
- `generateEmbedding` -> a hash-derived 3072-dim unit vector.

Usage rows are logged as provider `self_hosted`, model `fake-deterministic`, cost 0.

### Fixtures

`backend/src/scripts/data/ai-smoke-conversations.json`: ten conversations, 2-3 turns each,
with `script` = the language the customer writes in (contractor Hinglish price ask,
Devanagari homeowner, English dealer, haggler, wants a human, angry, photo ask, showroom
location, export buyer, very short Hinglish). Edit the file to add real chats; keep ids stable
so the diff stays meaningful.

### Checks (per turn, `ai-smoke.checks.ts`, unit-tested)

| check | meaning |
|---|---|
| `reply_not_empty` | a non-customer message arrived within the turn timeout |
| `price_only_after_search` | a rupee figure in the reply requires `search_products` (or the photo pre-match) in `metadata.decisionTrace.toolsCalled` |
| `script_matches_hinglish` | when the customer wrote Hinglish the reply is not plain English (`inferLanguageFromText` plus bot-side markers such as "ji", "hoon", "karke") |

### Running it

```bash
# 1. local backend with the fake provider and only the inbound message workers
cd backend && npx tsc -p tsconfig.json --outDir ./dist-tmp
AI_FAKE_PROVIDER=true DISABLE_BACKGROUND_WORKERS=true SANDBOX_MESSAGE_WORKERS=true \
  node --env-file=.env dist-tmp/src/main.js

# 2. owner token for the Local Admin org
node --env-file=backend/.env scripts/dev/local-login.mjs

# 3. the suite
cd backend && npm run smoke:ai            # all ten
SMOKE_ONLY=haggler-hinglish npm run smoke:ai   # one conversation, last-run file untouched
```

It drives `POST /playground/session/reset`, `/playground/session/start` and
`/playground/message` with phones `919100000001..10`, reads the replies straight from the local
`messages` table (refuses a non-local `DATABASE_URL`), prints every turn, the failed checks, and
a diff against `backend/.ai-smoke/last-run.json` (git-ignored: reply text, tools called, check
outcomes per turn). Exit code 1 on any failed check, 2 on a setup error. Env knobs: `API_URL`,
`SMOKE_TURN_TIMEOUT_MS` (default 60 s).

Run it before every prompt, tool-schema or routing change in `ai-agent.service.ts` and read the
diff: a changed reply is not a failure by itself, a new failed check is.

### Not yet

- No CI job for the smoke suite (needs a booted backend + migrated DB; the fake provider makes it
  possible later).
- No escalation / saved-field assertions yet (the roadmap's `escalate_to_human by turn N` and
  `update_lead_info saved city + sqft`): the fake never calls those tools, so they would only test
  the stub. They come with the LLM-backed variant (`AI_FAKE_PROVIDER` off, real key, ~$0.5-0.8 a run).
