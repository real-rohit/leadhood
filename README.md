<p align="center">
  <img src="frontend/public/brand/leadhood-wordmark.svg" alt="Leadhood" height="72">
</p>

<h3 align="center">Find businesses ready to grow, and show them how.</h3>

<p align="center">
  An AI agent and 4 apps that check businesses live on Google through <b>9 Scrapingdog APIs</b>, scores each one
  with proof, and writes a first message that offers the fix.
</p>

<p align="center">
  <a href="https://leadhood-web.onrender.com"><img alt="Live app" src="https://img.shields.io/badge/Live_app-leadhood--web.onrender.com-09D0EF?style=for-the-badge"></a>
  <a href="releases/leadhood.apk"><img alt="Android APK" src="https://img.shields.io/badge/Android-Download_APK-0E3E60?style=for-the-badge&logo=android&logoColor=white"></a>
  <a href="#every-scrapingdog-api-we-call-and-why"><img alt="Built on Scrapingdog" src="https://img.shields.io/badge/Built_on-Scrapingdog-02B0D7?style=for-the-badge"></a>
  <a href="docs/media/leadhood-demo-2min.mp4"><img alt="2-minute demo video" src="https://img.shields.io/badge/Demo-2_min_video-0E3E60?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

<p align="center">
  <img src="marketing/showcase/leadhood-web-and-app.png" alt="Leadhood on the web and on Android: scored companies with their signals, and a company's research brief" width="100%">
</p>

---

## The problem

**Small businesses make sales and growth decisions blind, and the answers are on Google.**

Every day an owner has three questions the live web can answer, but nobody has time to check it by hand:

| The question | Why it hurts today | Leadhood app that answers it |
|---|---|---|
| **Who should I sell to today?** | Lead lists are names and phone numbers with no reason to call | Hunts, Lead check |
| **Can buyers and Google's AI find me?** | More buyers ask Google's AI instead of scrolling results, and businesses don't know when they're left out | Website Check |
| **What are customers unhappy about?** | Bad reviews pile up unseen, yours and your competitors' | Review watch |

The answers are all public on Google Maps, Search, AI answers, reviews, jobs and news. But they're
scattered, they change every day, and Google blocks automated reading. **That's why Scrapingdog is
the core of Leadhood, not an add-on.**

**Proof from one live hunt of 15 dental clinics in Pune:**
- **0 of 15** showed up in Google's top results for *"best dental clinic in Pune"*;
- **12 of 15** were never named by Google AI Mode;
- one clinic rated **4.7★** overall averaged **3.4★** in its latest 10 reviews.

None of them knew. **Leadhood turns live Google data into today's sales and growth decisions: who to
sell to, what to fix, and what to say.**

## What Leadhood does

1. **You say who you want to help**, in plain words: *"Dental clinics in Pune with weak websites"*.
2. **An AI agent researches live.** It picks each Scrapingdog call itself (Maps, Search, AI Overview,
   AI Mode, reviews, jobs, news, LinkedIn, the website), within a credit budget. You watch every step.
3. **Every company gets a 0–100 score.** Each point is a real finding with the page it came from:
   a **gap you can fix** (weak website, not on Google, missing from AI answers, unhappy reviews) or a
   **buying moment** (hiring, funding, a new branch).
4. **A research brief and a first message** that names one real gap and offers the fix. The message
   must cite a stored signal, so the AI can't invent a reason.
5. **You stay in control:** *Watch*, *Approve first* (the default) or *Automatic* with a daily cap.
   Nothing is sent until you approve it.
6. **Monitors keep hunting** on a schedule and alert you (in the app and by email) when a new hot
   business appears.

**Hot is 40+, warm is 25+.** The best lead has both halves: a gap you can fix and a reason to act now.

## Try it

| | |
|---|---|
| 🌐 **Web app** | <https://leadhood-web.onrender.com>. Sign up with an email (no phone needed). The free server can take about a minute to wake up. |
| 📱 **Android** | [Download `leadhood.apk`](releases/leadhood.apk) (Android 7.0+). It opens the same live app, with the same account. Also at <https://leadhood-web.onrender.com/download/leadhood.apk>. |
| 🔑 **Your key** | Step 1 in the app asks for **your own Scrapingdog API key**. Leadhood tests it with Scrapingdog's `/account` before saving it, and every hunt then spends your own credits. |
| 🎬 **Demo video** | [`docs/media/leadhood-demo-2min.mp4`](docs/media/leadhood-demo-2min.mp4) (1:59): the problem, a live walk-through of the web and Android app, and how it uses Scrapingdog. Plan: [`docs/demo-video-plan.md`](docs/demo-video-plan.md). |
| 📊 **Pitch deck + video** | [`docs/leadhood-deck.pptx`](docs/leadhood-deck.pptx) (14 slides) and [`docs/media/leadhood-pitch.mp4`](docs/media/leadhood-pitch.mp4) (3:28), in the same seven chapters: problem statement, solution, API keys used, architecture, code structure, demo, process. Plan: [`docs/pitch-video-plan.md`](docs/pitch-video-plan.md). |
| 👀 **No key yet?** | Open the three **Demo** hunts on the Hunts screen. They are real runs we did on Scrapingdog, read-only (names of people left out). |

## Every Scrapingdog API we call, and why

**Our rule: no API without a reason.** Each call either adds points to the score or a fact to the
brief. (We removed the Screenshot API for that reason: it looked nice but proved nothing new.)

| Question it answers | Scrapingdog API | Path | Credits | Signal it produces |
|---|---|---|---|---|
| Who are the businesses? | Google Maps | `/google_maps` | 5 | No website on the listing (+15) |
| Is their website good? | Web Scraping | `/scrape` | 1 (5 with JS) | Weak website: no mobile viewport, no description, no contact (up to +15) |
| Can customers find them on Google? | Google Search | `/google` | 5 | Not in the top 10 for a buyer's search (+10); also finds decision makers on LinkedIn |
| Does Google's AI answer mention them? | Google AI Overview | `/google/ai_overview` | 5 | Missing from AI answers (+10) |
| Does Google's AI recommend them? | Google AI Mode | `/google/ai_mode` | 10 | Missing from AI answers (+10, shared cap) |
| Are their customers unhappy? | Google Maps Reviews | `/google_maps/reviews` | 5 | Review complaints, low rating (up to +10 each); competitors' pain |
| Are they hiring? | Google Jobs | `/google_jobs` | 5 | Hiring (+8, +15 for growth roles; cap 30) |
| Did they raise money or open a branch? | Google News | `/google_news/v2` | 5 | Funding (+25), expansion (+15), news (+3), last 12 months only |
| How big are they? | Company Profile | `/profile?type=company` | 10 | Right size for the seller (+5) |
| *Is the key valid, how many credits left?* | Account | `/account` | 0 | Key test and live balance |

Every path and parameter was checked against <https://www.scrapingdog.com/documentation/>.

## Scrapingdog across the platform: 4 apps

| App | What it does | Scrapingdog APIs |
|---|---|---|
| **Prospecting → Hunts** | The AI agent finds businesses ready to grow, scores them with proof and writes openers | All 9 |
| **Leads & Pipeline** | "Scrapingdog check" on any lead: its Maps listing, website, reviews, jobs, news and Google ranking, as an intent score with sources | Maps, Web Scraping, Maps Reviews, Jobs, News, Search |
| **Website Check** | "Google and AI visibility": is the site on Google's first page for a buyer's search, and does Google's AI Overview or AI Mode name it? Plus website issues and who ranks instead | Web Scraping, Search, AI Overview, AI Mode |
| **Customers → Review watch** | Your Google listing and your competitors': the latest reviews' average and new 1–2★ reviews (no reviewer names) | Maps, Maps Reviews |

Every app uses the account's own Scrapingdog key, the same 72 h cache, retries and rate limit, and the
Usage tab shows **credits by app**.

## Engineering highlights

| | |
|---|---|
| **Agentic tool calling** | One tool per Scrapingdog endpoint, with its credit cost in the tool description; the agent plans within a per-hunt budget (default 400) and calls `finish` when done. Gemini or Claude; with no AI key, a fixed plan runs the same tools. |
| **Response cache** | Every answer is stored under a SHA-256 of the endpoint and its sorted parameters (never the key) for 72 h. A repeat call costs 0 credits. |
| **Batching** | One Google Search, AI Overview or AI Mode call checks up to 20 companies at once. |
| **Rate-safe** | A process-wide semaphore keeps 4 calls in flight (the plan allows 5). Retries use exponential backoff with jitter and honour `Retry-After`. Typed errors: `bad_key`, `no_credits`, `rate_limited`. |
| **Provenance** | Every point in the score stores its source URL and endpoint (`prospect_signals`). Openers must cite a signal id, checked on the server. |
| **Live steps** | Each agent step is written to `hunt_events` and streamed to the browser over Server-Sent Events. |
| **Credit metering** | Every call, live or cached, is a row in `scrapingdog_calls`. The Usage tab shows credits per API, cache hits and credits per hot lead. |
| **Demo replay** | `LEADHOOD_DEMO_MODE=true` serves Scrapingdog and AI answers from the cache only: a live demo can't fail and costs nothing. |

## Architecture

```mermaid
flowchart LR
  W[Web app<br/>Next.js + Mantine] -- REST + SSE --> API[NestJS API]
  A[Android app<br/>WebView shell] --> W
  API --> HS[HuntService]
  HS -- BullMQ --> AG[Hunt agent<br/>Gemini / Claude tool calling<br/>or fixed plan]
  AG --> TB[HuntToolbox<br/>one tool per Scrapingdog API]
  TB --> SD[ScrapingdogClient<br/>semaphore · retries · credits]
  SD -- cache hit --> C[(scrapingdog_cache)]
  SD -- live --> SDAPI[(api.scrapingdog.com)]
  SD --> U[(scrapingdog_calls)]
  TB --> SC[Signals + score<br/>intent.util]
  SC --> DB[(prospect_companies<br/>prospect_signals<br/>hunt_events)]
  HS --> OP[Openers that cite a signal]
  M[Monitor tick] --> HS
  HS --> N[Notification + email]
```

| Where | What |
|---|---|
| `backend/src/modules/prospecting/providers/scrapingdog.client.ts` | The Scrapingdog client: endpoints, credits, cache key, semaphore, retries, errors |
| `backend/src/modules/prospecting/hunt/` | The agent, its tools, scoring, openers, monitors, demo hunts, worker and controller |
| `frontend/src/components/prospecting/hunts/` | Hunts screen (key step, demo hunts), live step log, companies, brief, usage |
| `android/` | The Android app (Java, no extra libraries) |
| `render.yaml` | One-click deploy: API, web app, Postgres and Key Value on Render's free tier |

Leadhood is a standalone AI prospecting platform built for the Scrapingdog hackathon. The
Scrapingdog client, the hunt agent, scoring, openers, monitors, usage panel, demo hunts, key-first
step, Android app and this landing page are included out of the box (set
`NEXT_PUBLIC_LEADHOOD_FULL_PLATFORM=true` to show the full workspace navigation).

## Run it locally

Requirements: Node 22, Postgres 16 with pgvector 0.7+, Redis. `docker compose up -d` starts both on
`localhost:5433` and `:6379`.

```bash
git clone https://github.com/real-rohit/leadhood && cd leadhood
docker compose up -d

cd backend
cp .env.example .env        # set JWT_SECRET, JWT_REFRESH_SECRET (openssl rand -hex 32)
                            # optional: GEMINI_API_KEY or ANTHROPIC_API_KEY for AI planning
npm ci && npm run db:migrate
LEADHOOD_SAMPLE_ORG_ID=$(node -e "console.log(crypto.randomUUID())") npm run start:dev   # :4000, loads the demo hunts

cd ../frontend
cp .env.example .env.local
npm ci && npx next dev --webpack                                                         # :3000
```

Sign up at <http://localhost:3000/register>, then follow **Step 1** to connect your Scrapingdog key.
Behind an HTTPS proxy, start Node with `NODE_USE_ENV_PROXY=1`.

**Deploy your own:** fork, then create a Render Blueprint from `render.yaml`.
**Android:** `cd android && gradle assembleRelease -PleadhoodUrl=https://your-host` (Android SDK 35).

## Tests

```bash
cd backend
npx jest src/modules/prospecting                                    # unit specs
STATUS_TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5433/leadhood \
  npx jest src/modules/prospecting                                  # + DB specs on a migrated local DB
npx tsc --noEmit -p tsconfig.json && (cd ../frontend && npx tsc --noEmit -p tsconfig.json)
```

The hunt DB spec runs a whole hunt with a scripted model and recorded Scrapingdog answers. It checks
the signals with sources, scores, the step log, openers that cite real signal ids, the owner-only
approval, the cache on a second run, the monitor alert and the offline demo replay.

## Built with Claude Code

Leadhood was built with **Claude Code** from one spec prompt:
- It set up a standalone repo with clean local and deploy wiring.
- It read Scrapingdog's documentation page by page and wrote each endpoint from it.
- It wrote the backend, screens, tests and Android app, and checked them against a local stack.

At runtime the product uses an LLM for planning the hunt, writing openers and suggesting hunts.
**Scores are always computed in code from Scrapingdog's answers, never by the model.**
