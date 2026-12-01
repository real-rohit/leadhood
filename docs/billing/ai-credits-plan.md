# AI platform keys, BYOK and plan credits — plan

Status (2026-11-11): **built on branch `feat/ai-credits`, tests green locally, not merged, nothing on prod changed.**
Owner decisions: proposed numbers accepted ("Yes, start building"); one margin for text, voice and video ("margin same").
Everything ships **off**: platform keys off, credits not enforced, BYOK off.

## 1. What the owner asked for

1. AI keys and models are no longer set per organisation. They move to Super Admin, starting as a copy of
   Stone eXpert's settings, and every org uses them.
2. BYOK (bring your own key) stays possible and configurable: off / optional / required, platform-wide and
   per org. **Off everywhere for now.**
3. Every org gets AI **credits** from its plan. Customers only ever see credits. Credits = real AI cost ×
   our margin, and the margin is editable. Raising the margin means fewer actions per credit pack, but
   the customer's numbers stay in credits.
4. Stone eXpert, VentaIQ and Aditya Mill Colony are exempt (unlimited).
5. Credits run out → upsell (upgrade plan). Business plan used up → top-up packs from ₹2,000. Otherwise AI
   stops for that org; nothing else in the CRM stops, and no customer message is lost.

## 2. What is there today (prod, read-only checks on 2026-11-11)

**Plans** (`backend/src/modules/billing/billing-plans.ts`; no saved override on prod, so these are live):

| Plan id    | Name     | ₹ / month (before GST) | ₹ / year | Users | WhatsApp numbers |
|------------|----------|------------------------|----------|-------|------------------|
| `starter`  | Starter  | 2,999                  | 29,990   | 3     | 1                |
| `growth`   | Growth   | 6,999                  | 69,990   | 10    | 3                |
| `business` | Business | 14,999                 | 149,990  | 25    | 5                |
| `trial`    | Trial    | free, 14 days at Growth size | —  | 10    | 3                |
| `custom`   | Custom   | priced per org in System Console | — | per org | per org   |

The pricing page and the plan comment still say "AI replies are unlimited: every workspace runs AI on its
own provider key". That text changes with this work.

**AI spend per org, last 30 days** (from `ai_usage_logs.cost_estimate`, USD, real provider cost):

| Org (slug)                    | AI calls | USD 30 days | USD last 7 days | Plan today       |
|-------------------------------|----------|-------------|-----------------|------------------|
| Stone eXpert (`shree-ram-stone`) | 174,526 | **$129.74** | $65.76          | none set (owner's own) |
| VentaIQ (`ventaiq-8jpbxx`)    | 3,956    | $2.28       | $1.92           | custom           |
| Aditya Mill Colony            | 2,170    | $0.06       | $0.06           | custom           |
| All other 15 orgs             | 0        | $0.00       | $0.00           | trial / starter / pending |

All AI spend today is in the three exempt orgs, so switching credits on blocks nobody who is using AI now.
It matters for new sign-ups.

Stone eXpert breakdown (30 days): Gemini without a service route $67.64 (general chat $22.59, vendor photo
reading $7.22, reply validation $7.17, call transcription $5.00, AI product photos $3.35, …), Claude replies
$40.67, decisions $13.21, extraction $3.35, checks $3.22, tasks $0.77. Spend is rising: about $2–3/day in
late October, **$12–14/day on 8–10 November** (≈ $400/month at that rate).

**Keys today:** everything lives in `organizations.settings.aiSettings` (plain jsonb): `providerKeys`
{gemini, claude, …}, legacy `apiKey`/`fallbackApiKey`, models (`model`, `lowEffortModel`, `photoReadModel`,
`imageModel`, `embeddingModel`, `transcriptionModel`, `fallbackModel`, `serviceModels`), plus a lot of
per-org behaviour in the same object (`followupPolicy`, `ruleAutoApprove`, pauses, caps…). Only
`AiCoreService` resolves keys. Orgs with keys: Stone eXpert, VentaIQ, Colony (Claude + Gemini), and
Diamond Company (an old single Gemini key, no AI use in 30 days).

**Budget today:** USD day/month/service caps per org, checked before every paid call in
`AiCoreService.assertSpendCapNotExceeded`, Redis counters fed by `logUsage`. A tripped cap pauses all AI
until someone resumes it; the bot then does the quiet "provider wait" hand-off (message kept, chat goes to
the team). This is the path credits plug into.

**"Wallet / top-up" today** is VentaIQ's own Razorpay balance for refunds (System Console). There is no
customer credit top-up yet; top-up packs are new, built on the Razorpay payment-link code that custom plans
already use.

## 3. Design

### 3.1 Platform AI settings (Super Admin)

- New `platform_settings` row `aiPlatform` holding only the **key + model** part of today's `aiSettings`:
  `providerKeys`, `provider`, `model`, `lowEffortModel`, `fallbackEnabled/Provider/Model`,
  `serviceModels`, `embeddingModel`, `imageModel`, `photoReadModel`, `assistantModel`,
  `transcriptionEnabled`, `transcriptionModel` (and `videoModel` when the Video Studio adds it).
- **Media vendors for the Video Studio** sit in the same setting and the same BYOK rules:
  `mediaKeys` { `elevenlabs`, `kling`, `runway`, `luma`, `fal`, `replicate` } (write-only, tested before
  save where the vendor has a cheap check call) and `mediaModels` { `tts` (ElevenLabs voice model),
  `videoGen` (provider + model, e.g. Veo / Kling / Runway / Luma / fal / Replicate) }. A BYOK org may paste
  its own keys for any of them; a vendor with no key at all is simply unavailable in the studio.
  `ai_usage_logs.provider` is a pg enum (`openai|gemini|claude|self_hosted|groq`), so a migration adds
  `elevenlabs`, `kling`, `runway`, `luma`, `fal`, `replicate`.
  Behaviour settings (`followupPolicy`, pauses, sales guards…) stay per org.
- One resolver in `AiCoreService`: **effective AI settings = org behaviour settings + key/model fields from
  (BYOK active for this org ? the org's own : the platform's)**. Every place that picks a key or model
  (`getProvider`, `resolveGeminiApiKey`, embeddings, transcription, photo/image calls) reads through it.
  Public method signatures do not change, so the Video Studio keeps working.
- Keys stay write-only: the UI and MCP get `providerKeyStatus` + `••••x9Kq` hints, MCP audit log redacts
  them, each new key is tested with `verifyApiKey` before it is saved — same rules as today.
- Super Admin UI: System Console → **AI platform** (Keys & models tab reuses the current
  `AiKeysAndServices` component in "platform" mode). MCP (super admin only): `get_ai_platform_settings`,
  `update_ai_platform_settings`.
- Org side: Settings → Organization → AI shows models read-only with "Managed by VentaIQ" and no key fields,
  unless BYOK is on for that org. MCP `get/update_ai_model_settings` follow the same rule (update is refused
  with a readable message when BYOK is off).
- Old per-org keys are **kept in the data, not deleted** (undo = switch the flag off).

### 3.2 BYOK

- Platform switch `aiPlatform.byok.mode`: `off` (default) / `optional` / `required`.
  Per-org override in Super Admin → Organization: `inherit` (default) / `off` / `optional` / `required`.
- `optional`: the org may paste its own keys; when a working key is saved, that org's calls use its keys,
  are logged with `byok = true` and **charge 0 credits**. No key → platform keys + credits.
- `required`: the org must add keys; until then AI is off for it with a clear "Add your AI key" message
  (web + phone), CRM keeps working.
- `off`: org key fields hidden; the org's old keys are ignored.

### 3.3 Credits

**Units.** Credits are whole numbers to the customer (shown rounded; stored with 4 decimals).

**Conversion (internal only):**
`credits for a call = real cost (USD) × USD→INR rate × margin × credits per rupee`

- `credits per rupee` is fixed from the owner's example: 3,000 credits ≈ ₹2,000 → **1.5 credits per ₹1**
  of list value.
- `margin` (default **2.0** — [Owner]) and `USD→INR rate` (default **₹88** — [Owner]) are editable in
  Super Admin. A call is charged with the margin in force at that moment; past usage never changes, so
  editing the margin shows the customer no jump in their numbers, only fewer actions from now on.
- Customers never see rupees, USD or the margin. Super Admin sees all three.

**Non-token pricing (voice and video).** Token-priced calls use the existing price tables. Voice and video
generation are charged from a **media price table in Super Admin** (real vendor price, editable when a
vendor changes prices), then the same `× rate × margin × 1.5`:
- ElevenLabs text-to-speech / voice clone: USD **per 1,000 characters** (TTS) and per second of audio
  where the vendor bills by time (speech-to-speech, dubbing). A one-time voice-clone fee, if any, is a
  fixed line.
- AI video (Veo, Kling, Runway, Luma, fal.ai, Replicate): USD **per generated second**, per provider and
  model (resolution / quality tier as separate rows where prices differ). Replicate/fal jobs billed by GPU
  time are logged with the vendor's reported cost when it returns one, else the table rate.
- Logged through `logUsage(…, costOverrideUsd)` with `metadata` { characters | seconds, vendor, model }.
- Because charges follow real cost, a **faceless video** (script + ElevenLabs voice + product photos / stock
  B-roll, no generated footage) costs far fewer credits than an AI-video-heavy one. The studio shows the
  credit estimate per video before it starts (`assertCreditsFor`). Rough idea at margin 2 and today's
  public prices: a 30 s faceless video ≈ 15–40 credits; 30 s of generated AI video ≈ several hundred to
  1,000+ credits depending on the model — exact numbers once the price table is filled ([Owner]: confirm
  the vendor price rows when they are entered).

**Plan grants (editable per plan in Super Admin, monthly, reset on the 1st, IST, no carry-over):**

Proposed mapping — **[Owner] please confirm or change.** The owner's example said "plan 300 → 3,000
credits ≈ ₹2,000"; the real plans are ₹2,999 / ₹6,999 / ₹14,999, so I read "300" as the ₹2,999 Starter.

| Plan     | Price / month | Credits / month | List value | Real AI cost covered at margin 2 (₹88/$) |
|----------|---------------|-----------------|------------|------------------------------------------|
| Trial    | free          | 1,000 (once)    | ₹667       | ₹333 ≈ $3.8                              |
| Starter  | ₹2,999        | **3,000**       | ₹2,000     | ₹1,000 ≈ $11.4                           |
| Growth   | ₹6,999        | 7,000           | ₹4,667     | ₹2,333 ≈ $26.5                           |
| Business | ₹14,999       | 15,000          | ₹10,000    | ₹5,000 ≈ $56.8                           |
| Custom   | per org       | set per org in Super Admin (default = Growth) | | |

Yearly plans get the same credits **per month**.

**Sanity check against real usage** (what an org like Stone eXpert would need, margin 2):
- Last 30 days $129.74 → ≈ **34,200 credits/month** → over Business (15,000) by ~19,000.
- At the 8–10 Nov rate (~$13/day) → ≈ **103,000 credits/month**.
- So a Stone eXpert-size customer would need Business plus about ₹13,000–₹62,000 of top-ups a month at
  margin 2. **[Owner]** decide whether that is the intended price, or whether margin / grants should be
  different (e.g. margin 1.5, or Business 30,000 credits). This is why the numbers are all editable.

**What a typical action costs** (shown to customers as credits, from Stone eXpert's last 30 days, margin 2):
one customer message handled by AI end to end (reply + checks + extraction + memory) ≈ **3 credits**
(upper bound: all of Stone eXpert's spend ÷ 10,000 AI turns), of which the reply call itself ≈ 0.24; one
photo read ≈ 0.6; one AI product photo ≈ 10; one call recording transcribed ≈ 0.2. The build computes this
table from `ai_usage_logs` averages and shows it on the credits page.

**Storage.**
- `ai_usage_logs` gets `credits numeric(12,4)` and `billed_by text` (`platform` | `byok` | `exempt`) on
  every row — the audit trail.
- New table `ai_credit_periods` (org, period `YYYY-MM`, granted, used, plan at grant time) and
  `ai_credit_topups` (org, pack, credits, credits_left, ₹ paid, Razorpay payment id, status, expires_at).
- Hot path: Redis counter `ai:credits:<org>:<YYYY-MM>` incremented in `logUsage`; rebuilt from
  `ai_usage_logs` when missing (same pattern as the spend counters).
- Order of use: plan credits first, then top-up credits (oldest first). Top-up credits last **12 months**
  ([Owner]).

### 3.4 Exempt orgs

`aiCredits.exemptOrgIds` in Super Admin, seeded with Stone eXpert (`e062021f…`), VentaIQ (`238a3f44…`) and
Aditya Mill Colony (`57d46fd9…`). Exempt orgs are metered (credits written to the log so the owner sees
what they would cost) but never blocked. Their USD safety caps ($20/day Stone eXpert, $5 VentaIQ, $5
Colony) stay as they are.

### 3.5 Quota end: warn, upsell, stop safely

- **80%** used: banner on the web dashboard and the phone app, notification to owner/admins (once per
  period).
- **100%** used: `AiCoreService` throws `AiCreditsExhaustedError` before the call. It extends
  `AiSpendCapExceededError` with scope `credits` **and keeps its `name`**, because existing code matches on
  `e.name === 'AiSpendCapExceededError'` (the bot skips its 70-step retry ladder on that name). Unlike a
  USD cap trip it does **not** set `spendCapPausedAt`: AI comes back by itself when credits are added or the
  month resets.
- What happens per area (each gets a test):
  - **Bot / customer chats:** message saved as always, quiet provider-wait hand-off to the team (existing
    path). No AI reply, no "out of credits" text to the customer.
  - **Follow-ups, drafts, nurture, AI Employees, task briefs, vendor checks, social/video jobs:** the job
    ends as "skipped: out of AI credits" instead of failing and retrying; queued BullMQ jobs check credits
    before they start; scheduled crons skip the org.
  - **Embeddings / transcription:** stop too (they cost money). Messages and recordings stay saved;
    a "catch up" backfill can run after credits return.
  - **Non-AI CRM** (inbox, leads, tasks, forms, broadcasts, templates): unchanged.
- **Upsell:** web + phone show "AI credits used up" with **Upgrade plan** (Starter → Growth → Business,
  existing checkout). On Business (and Custom) the button is **Buy credits**: top-up packs.
- **Top-up packs** (Super Admin editable; prices before GST, Razorpay adds 18%): ₹2,000 → 3,000 credits,
  ₹5,000 → 7,500, ₹10,000 → 15,000 ([Owner]). Paid with a Razorpay one-time payment link / order; credits
  are added on the `payment_link.paid` / `order.paid` webhook (idempotent on payment id). **[Owner]**:
  top-ups only for Business/Custom as asked, or also for smaller plans?
- **Expensive jobs (Video Studio, batch photo generation):** new public
  `aiCore.assertCreditsFor(orgId, estimatedUsd)` so a job checks it can afford the whole run before it
  starts and shows the cost in credits first.

### 3.6 Where customers see it

- Settings → Plan & Billing: **AI credits** card — used / left this month, resets on, top-up balance,
  "what things cost" table, Upgrade / Buy credits buttons, last 30 days by area (replies, photos, calls…).
- Web dashboard header banner (80% / 100%), phone app banner + the existing Billing status screen.
- AI Orchestration → Cost Controls: for non-BYOK orgs the USD caps are hidden (they become Super Admin-only
  safety caps); BYOK orgs keep them for their own keys.
- All text English in code, Hinglish/Hindi via `frontend/src/i18n/app/*` + `export-te-messages.mjs`.

### 3.7 Super Admin

System Console → **AI platform**: Keys & models · BYOK (mode + per-org overrides) · Credits (margin,
USD→INR, credits per plan, top-up packs, exempt list, warning %) · Usage (per org: credits used, real cost
₹/$, margin earned, BYOK/exempt flags, 30-day trend) · Adjust credits (grant/remove with a reason, logged).

### 3.8 MCP

- Super admin: `get_ai_platform_settings`, `update_ai_platform_settings`, `get_ai_credit_settings`,
  `update_ai_credit_settings`, `list_org_ai_credits`, `adjust_org_ai_credits`, `set_org_byok`.
- Org (same permissions as the app): `get_ai_credits` (balance, costs, history), `create_ai_topup_link`
  (MANAGE_BILLING, shows the price first).
- Org owner / admin: `get_ai_spend_summary` (credits used today / this week from Monday / this month
  in India time, quota, top-up credits, next step), the same data as the dashboard header widget
  (`GET /ai/credits/summary`).
- MCP hints for the new System Console page and the credits card; AI Employees tool tiers for every new tool
  (spend tools `ask: true`).

### 3.9 Video Studio (other session)

The key interface does not change: keep calling `resolveGeminiApiKey`, `assertSpendCapNotExceeded` and
`logUsage(…, costOverrideUsd)` inside `AiCoreService`. Credits are charged from `logUsage` automatically.
New for them: `assertCreditsFor(orgId, estimatedUsd)` before a Veo run, and `AiCreditsExhaustedError`
(still named `AiSpendCapExceededError`). For ElevenLabs and the non-Gemini video vendors: read keys
through a new `aiCore.resolveMediaKey(orgId, vendor)` (platform key, or the org's own under BYOK) and log
each generation with `logUsage` using the media price table (`aiCore.mediaCostUsd(vendor, model, {characters
| seconds})`), so all vendors are metered the same way. A note goes to that session when the code lands.

## 4. Rollout (each prod step waits for the owner's OK)

All behind `aiPlatform.enabled` (keys) and `aiCredits.enabled` (credits), both **off** when deployed.

1. Merge + deploy with both flags off → no behaviour change. Migration adds columns/tables only.
2. **[Owner OK]** Backup `organizations.settings->aiSettings` of every org into
   `ai_settings_backup_20261111_platform`; copy Stone eXpert's key + model fields into `aiPlatform`
   (I show the exact fields, keys masked, before running it).
3. **[Owner OK]** Turn `aiPlatform.enabled` on → every org runs on the platform keys. Check Stone eXpert,
   VentaIQ, Colony replies for an hour. Undo = flag off.
4. **[Owner OK]** Turn `aiCredits.enabled` on with the confirmed plan mapping and exempt list. Shows
   who gets how many credits first (today: nobody outside the exempt list uses AI). Undo = flag off.
5. Pricing page / plan text updated to "includes N AI credits per month".

## 5. Tests

- Unit: credit conversion, margin change, period reset, plan-first-then-top-up order, exempt, BYOK
  (0 credits), BYOK required with no key, resolver picks platform vs org fields, keys never in responses.
- Integration (local DB): exhausted org → bot hand-off without retries, follow-up/job skipped, CRM routes
  still work, top-up webhook idempotent, 80% notification once.
- `npm run lint` (incl. `check-mcp-hints`), backend tests, `flutter analyze`, boot test of the compiled
  backend last.

## 6. Open decisions for the owner

1. Plan → credits: Starter 3,000 / Growth 7,000 / Business 15,000 / Trial 1,000 once / Custom per org?
2. Default margin 2.0 and USD→INR ₹88?
3. Top-up packs ₹2,000 / ₹5,000 / ₹10,000 at the same 1.5 credits per ₹1? Only for Business/Custom, or for
   every plan?
4. Top-up credits valid 12 months; plan credits reset monthly with no carry-over?
5. Stone eXpert-size usage would need ~34k–100k credits/month — is that the intended price level?
6. Same margin for voice/video as for text, or a separate (higher) margin for AI video generation?


## 7. What was built (branch `feat/ai-credits`)

- **Backend:** `platform_settings` rows `aiPlatform` (keys/models/BYOK) and `aiCredits` (margin, rate, plan credits,
  exempt list, packs, price table); resolver in `AiCoreService` (`effectiveFor`); credit check before every paid call
  and credit metering in `logUsage` (`ai_usage_logs.credits`, `billed_by`); top-ups via Razorpay payment links +
  `payment_link.*` webhook (idempotent); migration `0316_ai_credits` (additive). Credits-out error is a readable
  HTTP 403 `code: ai_credits_used_up` (not 402: both apps lock the whole workspace on 402).
- **Safe stop:** bot keeps its quiet hand-off (no retries); follow-ups park 6 h instead of sending an unchecked
  default nudge; AI Employee runs stop as "AI credits used up"; Video Studio gets `assertCreditsFor`,
  `resolveMediaKey`, `mediaCostUsd`, `logMediaUsage`, `assertMediaSpend`.
- **Web:** System Console → AI platform (keys & models, voice/video keys, BYOK, credits, workspaces table with
  30-day real cost and the same usage in credits, exempt switch, add/remove credits, copy from a workspace with a
  preview); Plan & Billing → AI credits card (balance, packs, what things cost, usage by area); dashboard banner at
  80% / used up; Settings → AI read-only "managed by VentaIQ" without BYOK. i18n `webAiCredits.*`, MCP hints.
- **Phone:** banner on the main screen, AI credits on the Billing screen.
- **MCP:** `get_ai_credits`, `get_ai_spend_summary`, `create_ai_topup_link`, `get_ai_platform_settings`, `update_ai_platform_models`,
  `update_ai_platform_settings`, `update_ai_credit_settings`, `copy_ai_settings_to_platform`,
  `list_org_ai_credits`, `adjust_org_ai_credits`, `set_org_byok` (AI Employees: T8, top-up T7 with ask).
- **Fixed on the way:** MCP audit log did not hide `providerKeys` objects (keys could be logged); phone Billing
  screen showed made-up numbers ("WA Credits 1200", seats from fields the API never sends); phone AI keys screen
  saved fields the server ignores (keys typed there were never used); setup checklist asked for a Gemini key
  even when platform keys cover it.
- **Tested locally (local DB, compiled backend, fake AI provider):** copy → enable → org page managed, no key in
  any response; credits on → AI call blocked with the readable 403, no pause flag; top-up webhook sent twice adds
  3,000 credits once; AI back on after the top-up; a $1.80 voice job → 475.2 credits taken from the pack; BYOK
  call logged at 0 credits. Unit tests for conversion, periods, top-up order, price table, resolver, BYOK, errors.

## 8. Prod steps (each waits for the owner's OK)

1. Merge + push to master (auto-deploy). Migration 0316 runs on boot. Flags stay off, no behaviour change.
2. System Console → AI platform → Copy from a workspace → Stone eXpert → check the preview → Copy.
   (The previous platform value is kept in `platform_settings.aiPlatformBackup`; org settings are not changed.)
3. Switch "Use platform keys for every workspace" on. Watch Stone eXpert / VentaIQ / Colony replies for an hour.
   Undo: switch it off.
4. Check the Workspaces tab (30-day cost vs plan credits), check the voice / video price rows, then switch
   "Enforce credits" on. Undo: switch it off.
5. Update the pricing page / plan text ("includes N AI credits a month").

## 9. Next (owner requests 2026-11-11): 9.1 and 9.2 built, 9.3 in a separate session

### 9.1 Onboarding AI is paid by VentaIQ, not the customer's credits (built)
- New credits setting `onboarding`: `enabled` (default on), `days` (window, default 14), `capCredits` per org
  (platform money cap, default 1,000 credits ≈ ₹333 real cost at margin 2), `operations` (editable list).
- Window: from the org's creation until onboarding is marked done (`settings.onboarding.completedAt`) or
  `days` pass, whichever is first.
- A call is billed `onboarding` (counted in its own counter, not the org's credits) when credits apply, the org is
  in its window, the operation is on the list and the org is under its cap; after the cap it is normal credits.
- Operations tagged by default (names from prod `ai_usage_logs`, owner to check):
  `product_profile` (product photo describe/caption on import), `embedding` (product / knowledge embeddings),
  `category_definition` (category describe), `marketing_site_copy`, `marketing_site_art`, `marketing_site_fixes`
  (first website), and any `onboarding_*` operation (setup helpers / phone onboarding; new setup code must use that
  prefix). Not tagged: chat replies, follow-ups, AI photos (`product_image_generation`), vendor work.
- Super Admin edits all of it; usage rows say `billed_by = onboarding`.

### 9.2 Onboarding cost report (built)
- System Console → AI platform → Onboarding: every org's onboarding (start, done date, status), real cost ₹ and $
  split text / photo / embedding / website / voice / video, credits it would have used; filters (date range, plan),
  totals, average per onboarding, CSV export. Computed from tagged operations inside each org's window, so it also
  works for orgs that onboarded before this feature.
- Same report inside the VentaIQ org (the sales-funnel workspace from `SalesFunnelService.getSettings()`), owner /
  admin only; other orgs never see it. MCP `get_onboarding_costs` (super admin, or VentaIQ owner/admin), hints, i18n.

### 9.4 What was built for 9.1 / 9.2 (branch `feat/ai-credits`)
- `aiCredits.onboarding` { enabled: true, days: 14, capCredits: 1000, operations } in the credits setting (no
  migration: `billed_by` is varchar(10) and `onboarding` fits). Settings saved before get the defaults.
- `logUsage`: a platform-billed call for a listed operation, in the window, under the cap is written with
  `billed_by = onboarding` and counted in Redis `ai:credits:onboarding:<org>` (rebuilt from the log), never in the
  org's credits. A call that would cross the cap is charged to the org in full. Before a call, a covered operation
  still runs when the org's own credits are used up. Exempt / BYOK / platform-keys-off calls are not touched.
- Cap checks now pass the operation name for embeddings, product photo describe / caption and image calls.
  Fixed on the way: `captionProductImage` made paid calls without logging them; it now logs `product_profile`.
- Report: `AiOnboardingCostsService` (window per org in SQL, maths in `buildOnboardingCostsReport`, CSV in
  `onboardingCostsCsv`). Routes: `GET admin/ai-platform/onboarding-costs[/csv]` (super admin) and
  `GET ai/onboarding-costs[/csv|/access]` (owner / admin of the workspace set in System Console → Sales funnel;
  every other workspace gets 403). Filters: `from`, `to` (sign-up date, India time, default last 90 days), `plan`.
- Web: System Console → AI platform → **Onboarding** tab (settings card + report), Settings → **Onboarding costs**
  in the VentaIQ workspace only. i18n `webOnboardingCosts.*`. MCP `get_onboarding_costs` (AI Employees tier 8),
  `update_ai_credit_settings` takes `onboarding`, hints on `/dashboard/settings/onboarding-costs`.
- Tested: unit tests (settings, window, areas, report, CSV, claim / cap / covers), the report SQL on a throwaway
  Postgres (tagged ops only, prefix escape, done date ends the window, plan filter, access).

### 9.3 Super Admin PIN gate (separate branch / commit)
- Owner request: PIN-gated Super Admin access from the VentaIQ org header, WhatsApp OTP built but off, WhatsApp
  number roles (sales / operations / OTP sender) extending `set_whatsapp_default_notifier` /
  `set_whatsapp_instance_purpose`. Security: only on top of a logged-in allowed owner/admin, hashed PIN, lockout
  after 5 tries, audit log, server-side elevation check bound to user + session, gate can be switched off. PIN
  never over MCP.

## 10. Live vendor prices (branch `claude/costing-price-sync`)

Credits are only as good as the vendor prices under them, so a vendor raise must never be billed at an
old price.

- **Daily sync** (`VendorPricesService`, off with `DISABLE_BACKGROUND_WORKERS=true` / tests; one replica
  via a Redis lock): reads LiteLLM's `model_prices_and_context_window.json` (main) and OpenRouter
  `/api/v1/models` (fills gaps) for the Claude / Gemini models used in the last 60 days (plus the Veo
  models and `gemini-embedding-2`), and writes `vendor_live_prices` (migration 0379). Sync status:
  `platform_settings.vendorPriceSync`.
- **Lookup order** (synchronous, in-memory cache reloaded every 30 min on every replica): live feed price →
  System Console override (voice / video table) → hardcoded default. `claudeRatesFor`, `geminiRatesFor`,
  `embeddingCostUsd` and `mediaPriceFor` (Gemini / Veo) read it; signatures unchanged.
- **Safety rules** (`vendor-price-overlay.util.ts`, per field): higher → billed at once; up to 2% lower →
  billed; more lower → our price until a super admin approves that exact value; more than 5x off either
  way → rejected and flagged.
- **No feed** (ElevenLabs, HeyGen, Higgsfield, Meta WhatsApp, fal, Replicate, Runway, Kling, Luma, and
  used models no feed lists): "last checked" date, alert when older than 60 days (at most weekly).
- **Alerts**: one in-app notification (+ push) per sync to every super admin, in VentaIQ's workspace when
  they are in it; each change is told once.
- **UI**: System Console → AI platform → Vendor prices. **MCP** (super admin, T8): `get_vendor_prices`,
  `refresh_vendor_prices`, `review_vendor_price`.
- Not covered yet: OpenAI token prices (inline in `ai-core.service.ts`), the Video Studio model / TTS
  tables (estimates; vendor prices without a feed), Gemini context-cache storage and long-context tiers.

## Outside India: US dollar price list, and no refunds (owner, 2026-11-24)

**Who pays in what.** India pays in rupees plus 18% GST, as before. Every other country pays in US dollars
with no GST added. A workspace's currency (`organizations.settings.billingCurrency`) is worked out the
first time Plan & Billing opens and then stays fixed: from the country of its own WhatsApp numbers (any +91
number = India), else from its timezone (UTC says nothing); with no signal it is INR and nothing is saved
yet. A super admin can change it in System Console → the workspace → Billing currency (MCP:
`set_billing_currency`). A running plan keeps its currency. The website shows the USD list to visitors
whose browser timezone is outside India.

**USD numbers** (editable: prices in System Console → Plans, credits and packs in AI platform → Credits):

| Plan     | $ / month | $ / year | Credits / month | Real AI cost at most | Left after AI and 5% card fees |
|----------|-----------|----------|-----------------|----------------------|--------------------------------|
| Starter  | 100       | 1,000    | 10,000          | $37.88 (38%)         | $57                            |
| Growth   | 229       | 2,290    | 23,000          | $87.12 (38%)         | $130                           |
| Business | 499       | 4,990    | 50,000          | $189.39 (38%)        | $285                           |

India for comparison: Starter ₹2,999 → 3,000 credits → real cost at most ₹1,000 (33%), about $23 left.
One credit costs VentaIQ 1 ÷ (88 × 2 × 1.5) = $0.0038 (₹0.33) in both lists; only the selling price differs:
1 credit = 1 US cent abroad (plans and packs), ₹0.67 (≈ 0.76 cent) in India's packs.

USD credit packs: $25 → 2,500, $60 → 6,000, $120 → 12,000 credits (2.64× real cost; India packs are 2×).

**Never at a loss (checked on every save, both currencies):**
- a plan's monthly credits may cost at most 60% of what the plan brings in each month (`planLossError`;
  the yearly price ÷ 12 is checked too, and USD prices first lose 5% to foreign-card fees);
- a credit pack may not sell credits below their real AI cost (USD packs: plus the 5%).

**No refunds, every country.** The 30-day money-back guarantee is removed everywhere (web, phone, MCP,
policy pages). A customer can cancel: renewal stops and the plan runs to the end of the paid period. Money
only goes back by itself to correct a charge that should not have happened: a double charge for one period,
a renewal charged after a cancel, and the unused days of the old plan on an upgrade.

**Open points for the owner:** Razorpay must have international payments and USD enabled on the account;
the GST wording on export invoices (with or without LUT) should be confirmed by the CA (`INVOICE_EXPORT_NOTE`).
