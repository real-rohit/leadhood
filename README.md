# Leadhood

**An AI agent that finds businesses ready to grow — and shows them how — built on Scrapingdog's APIs.**

You type a hunt in plain English, such as *"D2C skincare brands in Jaipur hiring marketers"*.
Leadhood's agent plans and runs the Scrapingdog calls it needs, then scores every company it finds
from 0 to 100 on real buying signals. Each point links to the page it came from. It also writes an
opening line that cites one of those signals, and nothing is sent until you approve it.

Leadhood is the hackathon edition of **VentaIQ**, an existing AI sales platform for Indian MSMEs.
The rules allow a previously built project updated with the sponsor's APIs, and this repo is that
update. Scrapingdog is the only source of web data in a hunt.

---

## What it does

| | |
|---|---|
| **Hunt** | A plain-English hunt runs as a Claude tool-calling agent. Each Scrapingdog endpoint is one tool. You watch every step live (Server-Sent Events). |
| **Suggest hunts** | Not sure what to hunt? Describe what you sell or give your website. Leadhood reads the site through Scrapingdog and suggests three hunts. |
| **Intent score 0–100** | Every point is a stored signal with a type, a short text, the source URL and the Scrapingdog endpoint that found it. Signals are computed in code from Scrapingdog's answers, never invented by the AI. |
| **Research brief** | Per company: score, signals with sources, website audit, LinkedIn size and industry, decision makers, and openers. |
| **Signal-cited openers** | One first line per contact, citing one of that company's signal ids (checked server-side). Three modes: **Watch** (find and score only), **Approve first** (the default), **Automatic** (approved up to a daily cap). Cold email only takes approved openers. |
| **Competitor pain** | Your competitors' 1–2 star Google reviews, so openers can speak to what their customers dislike. No reviewer names are stored. |
| **Monitors** | A saved hunt re-runs on a schedule (BullMQ). A new company at or above your score threshold triggers an in-app notification and an email. |
| **Scrapingdog usage** | Credits and calls per endpoint, cache hits and credits they saved, credits per lead and per hot lead. Shown for all hunts or for one. |
| **Demo mode** | `LEADHOOD_DEMO_MODE=true` serves Scrapingdog and Claude only from the recorded cache, so the three pre-run demo hunts replay offline with no credits spent. |

## Architecture

```mermaid
flowchart LR
  U[Web app<br/>Next.js + Mantine] -- REST + SSE --> API[NestJS API<br/>HuntController]
  API --> HS[HuntService]
  HS -- BullMQ job / in-process --> AG[Hunt agent loop<br/>Claude tool calling]
  AG -- tool_use --> TB[HuntToolbox<br/>one tool per endpoint]
  TB --> SD[ScrapingdogClient<br/>retries · timeouts · credits]
  SD -- cache hit --> C[(scrapingdog_cache<br/>Postgres)]
  SD -- live --> SDAPI[(api.scrapingdog.com)]
  TB --> SIG[intent.util<br/>signals + score]
  SIG --> DB[(prospect_companies<br/>prospect_signals<br/>hunt_events)]
  SD --> USE[(scrapingdog_calls<br/>usage per call)]
  HS --> OP[Openers<br/>Claude structured output<br/>cites a signal id]
  OP --> DB
  W[HuntWorker tick<br/>every 5 min] --> HS
  HS --> N[Notifications + email<br/>new hot companies]
```

- **Backend:** `backend/src/modules/prospecting/`
  - `providers/scrapingdog.client.ts`: the client.
  - `scrapingdog.service.ts`: key lookup, DB cache, usage.
  - `hunt/`: the agent, its tools, scoring, openers, monitors, worker and controller.
- **Choice of brain:** Claude (`ANTHROPIC_API_KEY`), or Gemini (`GEMINI_API_KEY`, free from Google AI
  Studio) through an adapter that speaks the same tool-calling loop, or **no AI at all**: a fixed
  hunt plan over the same Scrapingdog tools, with template openers that still cite a signal. So
  Leadhood runs on a Scrapingdog key alone.
- **Agent loop:** a manual tool-use loop on the Claude Messages API (`@anthropic-ai/sdk`). The tools
  run inside this backend because they hold the Scrapingdog key, the cache and the database. Every
  step is written to `hunt_events` and streamed to the screen.
- **Frontend:** `frontend/src/components/prospecting/hunts/` and
  `frontend/src/app/dashboard/prospecting/hunts/[id]`. Prospecting opens on the Hunts tab.

## Every Scrapingdog endpoint used, and why

Each path and parameter below was checked against <https://www.scrapingdog.com/documentation/> on
2026-11-30. Credit costs are the documented ones.

| Endpoint | Path | Credits | Why Leadhood uses it |
|---|---|---|---|
| Google Maps Search | `GET /google_maps` | 5 | Finds the companies: name, website, phone, rating, review count and `data_id`. A missing website or a low rating is already a signal. |
| Google Maps Reviews | `GET /google_maps/reviews` | 5 | Complaints in a company's recent reviews; also a **competitor's** unhappy customers. |
| Web Scraping | `GET /scrape` | 1 (5 with `dynamic=true`) | Reads each website for an audit: title, description, mobile viewport, headings, contact options, structured data. Also reads your own site to suggest hunts. |
| Google Search | `GET /google` | 5 | One search for the words a buyer would type checks up to 20 companies: who is missing from the top results. It also finds LinkedIn company pages and decision makers (`site:linkedin.com/...`). |
| Google AI Overview | `GET /google/ai_overview` | 5 | Uses the `ai_overview.url` from the Search answer. Which companies Google's AI answer names or cites. |
| Google AI Mode | `GET /google/ai_mode` | 10 | Asks AI Mode the buyer's question; companies it leaves out are invisible to AI-led buyers. |
| Google Jobs | `GET /google_jobs` | 5 | Open roles. Hiring for marketing, sales or growth means budget and a need now (15 points; other roles 8). |
| Google News | `GET /google_news/v2` | 5 | Funding (25 points), expansion and launches (15), other news (3). |
| Company Profile | `GET /profile?type=company` | 10 | LinkedIn company size, industry and headquarters. |
| Account | `GET /account` | 0 | The **Test** button in settings: checks the key and shows credits left. |

**Using credits well**
- A DB response cache is keyed by endpoint and params (never the key), so the same question is never
  paid for twice.
- Search, AI Overview and AI Mode each check up to 20 companies per call.
- The agent sees each tool's cost and the hunt's credit budget, and deep checks only the most
  promising companies.
- Retries cover 429 and 5xx with backoff. 401/403 map to `bad_key`; 402 at once, and 429 after the
  retries, map to `no_credits`.
- Every call, live or cached, is a row in `scrapingdog_calls`.

### Intent score

Bands: **hot 40+**, **warm 25+**. In the live demo hunts no real company stacked more than four
signals; 40 already means several independent reasons to talk now. Monitors alert from 40 by default.

The score is the sum of signal points, with a cap per type (so no single signal can fill the score),
capped again at 100 overall:

| Signal | Points | Cap | Signal | Points | Cap |
|---|---|---|---|---|---|
| Hiring (growth role / other) | 15 / 8 | 30 | Not in Google top results | 10 | 10 |
| Funding | 25 | 25 | Not in AI answers | 10 | 10 |
| Expansion | 15 | 20 | Review complaints | 6–10 | 10 |
| Weak website (4 per issue) | ≤ 15 | 15 | Low Google rating | 6–10 | 10 |
| No website | 15 | 15 | Company size fits (2–500) | 5 | 5 |

## What was new for the hackathon, and what came from VentaIQ

**New in this repo:**
- Scrapingdog client and service: 11 endpoints, retries, timeouts, DB cache, credit tracking, demo
  mode.
- Per-org Scrapingdog key with an env fallback, and the settings card with its Test button.
- The Hunt agent (Claude tool calling, one tool per endpoint), its step log and SSE stream.
- Signals, intent scoring and the research brief.
- Signal-cited openers with Watch / Approve first / Automatic (daily cap) modes, and the cold-email
  gate that only sends approved ones.
- Monitors with notification and email alerts, the usage panel, and recorded-answer replay for an
  offline demo.
- Migration `0481_leadhood_scrapingdog.sql`, the rebrand, the landing page and the share preview.

**From the VentaIQ base, reused:**
- NestJS and Next.js app, auth, orgs and roles, Drizzle schema and migrations, BullMQ, notifications.
- The Prospecting module (lists, companies, contacts, the existing opener and approval flow, email
  checking) and the cold email sender.
- The website-check page parser used for the audit, the i18n system and the org module switches.
- Modules outside the story are off by default through those switches: WhatsApp groups, trading,
  mobile app, video studio, Colony and Vastu. Their code and data are kept.

## How AI coding tools were used

Leadhood was built with **Claude Code**, working from one long spec prompt:
- It made the separate repo and stripped VentaIQ's prod wiring (deploy scripts, SSH notes, prod
  URLs, release workflows).
- It read Scrapingdog's documentation page by page and wrote each endpoint from it.
- It wrote the backend, the screens and the tests, ran them against a local Postgres, and committed
  in small steps.

The product itself uses Claude at runtime in three places: the hunt agent (tool calling), the opener
writer (structured output that must cite a signal id) and the hunt suggestions. Scores never come
from the model.

## Setup

Requirements: Node 22, Postgres 16 with pgvector 0.7+ (needed for `halfvec`), and Redis.
`docker compose up -d` starts both on `localhost:5433` and `:6379`.

```bash
git clone <this repo> leadhood && cd leadhood
docker compose up -d                       # Postgres (pgvector) + Redis, local only

cd backend
cp .env.example .env                       # then fill in:
#   JWT_SECRET / JWT_REFRESH_SECRET   (openssl rand -hex 32)
#   SCRAPINGDOG_API_KEY               (or save it per org in Prospecting → Settings)
#   GEMINI_API_KEY or ANTHROPIC_API_KEY   (optional: without one, hunts run the fixed plan)
npm ci
npm run db:migrate
npm run start:dev                          # API on http://localhost:4000

cd ../frontend
cp .env.example .env.local
npm ci
npx next dev --webpack                     # http://localhost:3000
```

Behind an HTTPS proxy (some cloud sandboxes), start Node with `NODE_USE_ENV_PROXY=1` so its
built-in `fetch` uses `HTTPS_PROXY`. Without it, Scrapingdog and Gemini calls fail as "not
reachable", and a hunt stops after three such failures in a row.

Then sign up at `http://localhost:3000/register`. The app opens on **Prospecting → Hunts**. Add
your Scrapingdog key under **Settings** and press **Test**.

Keys are read only from `backend/.env` or the org's settings. They are encrypted at rest, never
logged, never returned to the browser (only "saved, ending in 1234") and never committed.

### Demo mode (offline)

1. With demo mode off and both keys set, record the three demo hunts once:
   ```bash
   cd backend && npx tsc -p tsconfig.json --outDir dist-tmp
   DISABLE_BACKGROUND_WORKERS=true node --env-file=.env dist-tmp/src/scripts/leadhood-demo-hunts.js
   ```
   This runs the hunts live and pins every Scrapingdog and Claude answer in the cache.
2. Set `LEADHOOD_DEMO_MODE=true` and restart the backend.
3. **Run again** on a demo hunt now replays from the cache: no network, no credits. A new hunt in
   demo mode stops with a clear "not recorded" message.

## Tests

```bash
cd backend
npx jest src/modules/prospecting                       # unit specs
STATUS_TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5433/leadhood \
  npx jest src/modules/prospecting                     # + DB specs (needs a migrated local DB)
npx tsc --noEmit -p tsconfig.json
cd ../frontend && npx tsc --noEmit -p tsconfig.json
```

The hunt DB spec (`hunt/hunt.db.spec.ts`) runs a whole hunt with a scripted model and recorded
Scrapingdog answers, and checks:
- companies, signals with sources, scores and the step log;
- openers citing real signal ids, and the automatic mode's daily cap;
- the owner-only approval, and the second run hitting the cache;
- the monitor alert and the offline demo replay.
