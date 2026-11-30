# Meta engine (M4) dry run: Stone eXpert

Date: 2026-11-24. Org `e062021f-560c-4bf0-84c8-b45d1fb07cba`. Script: `scripts/meta-engine/dry-run.ts`
(run from `backend/`: `npx tsx ../scripts/meta-engine/dry-run.ts <orgId> <days> [ceiling]`).

**How it was run.** Read-only SQL on the prod database (every statement in a `READ ONLY` transaction with
a 60 s statement timeout), then the engine's own decision step (`meta-engine.rules.ts` `decide`, over the
optimiser's `buildRecommendations`) in memory. No Meta API call, no write anywhere, no customer data
below (counts only; ad sets are described, not named).

**What prod cannot give the dry run** (the real loop reads these from Meta every run):

| Missing on prod | Proxy used here |
|---|---|
| Daily budget of each ad set / campaign | Average daily spend of the last 7 days |
| Learning state (`learning_stage_info`) | Treated as "not learning" |
| Created time of ads and ad sets | First day with spend in `meta_ad_insights_daily` (synced since 2026-11-01) |
| Sales ledger (S1 is not on prod yet) | Lead funnel: won leads, `customer_purchases` / lead value (as the ROI page) |
| Visits | Visit-form slips linked to ad leads (none in the window) |
| M3 creative verdicts, M2 audiences, M1 readiness | Not read (those tables are not on prod) |

A first version of the script ran the full lead-funnel query over every lead of the org and took more
than 7 minutes on the 2-CPU prod database; it was cancelled (`pg_cancel_backend`, own query only) and the
script now narrows the funnel to ad leads (about 4 s).

## Saved settings today

Optimiser settings `{}` and engine settings `{}`: **no daily budget ceiling**, engine off. So with the
engine switched to apply today, **it would only propose** (cap "no ceiling → propose only").

## Money picture

| Window | Spend | Leads | Qualified | Visits | Sales | Sale value | Cost / lead | Cost / qualified |
|---|---|---|---|---|---|---|---|---|
| Yesterday (23 Nov) | ₹801 | 52 | 1 | 0 | 0 | ₹0 | ₹15 | ₹801 |
| Last 7 days | ₹4,496 | 287 | 8 | 0 | 0 | ₹0 | ₹16 | ₹562 |
| Last 30 days | ₹17,208 | 683 | 40 | 0 | 0 | ₹0 | ₹25 | ₹430 |

Leads = leads that came in the window and what they did so far. No sale and no visit is linked to an ad
lead in the window, so cost per visit / sale and ROAS are empty: the engine cannot judge on sales yet and
falls back to cost per qualified lead (this is the gap S1–S3 and M0 close once merged and switched on).

Account now: 12 ads, 5 ad sets, 3 campaigns with spend in the last 30 days; 4 ads in 2 ad sets running
(total daily budget by proxy ₹642).

## What it would have changed

**Last 30 days (the owner's question):**

| # | Decision | Object | Evidence (30 days) | Today (no ceiling) | With a ceiling of ₹770 (proxy total × 1.2) |
|---|---|---|---|---|---|
| 1 | Pause ad | One of 3 running ads in the west-India zone ad set | ₹1,475 spent, 55 leads, 1 qualified → ₹1,475 per qualified, 3.4 × the account's ₹430; no sale; ad set has 2 other running ads | Proposal (no ceiling) | **Applied**: passes every pause gate (spend ≥ ₹1,000, ≥ 10 leads, ≥ 2.5 × account cost per qualified, older than 7 days, not the last running ad, no sale) |
| 2 | Raise budget | Lookalike ad set (recent leads 1 %) | ₹5,585 spent, 415 leads, 24 qualified → ₹233 per qualified vs account ₹430 | Proposal (no ceiling) | **Applied**: ₹404 → ₹484 a day (+19.8 %, inside the 20 % step; total ₹722 stays under ₹770) |

**Last 7 days (the engine's default window):**

| # | Decision | Object | Evidence (7 days) | Today (no ceiling) | With a ceiling of ₹770 |
|---|---|---|---|---|---|
| 1 | Raise budget | Lookalike ad set | ₹2,828, 224 leads, 8 qualified → ₹353 per qualified vs account ₹562 | Proposal | **Applied**: ₹404 → ₹484 |
| 2 | Lower budget | West-India zone ad set | ₹1,668, 63 leads, 0 qualified, no sale | Proposal | **Applied**: ₹238 → ₹191 (−20 %) |

In the 7-day window no ad is paused. Pause candidates come from the optimiser's losers and M3's creative
verdicts; the west-India ads have no qualified lead, but the optimiser's cost-per-lead rule does not fire
(₹26 per lead is under twice the account's ₹16), and M3 verdicts were not available on prod. The engine
moves money away at the ad set level instead (budget −20 %).

Nothing was skipped for hands-off, once-a-day, learning or the run limit (none set / none hit).

## What to tell the owner before switching it on

1. Set the **total daily budget ceiling** first (Meta ads → Meta engine → Settings). Without it the engine
   proposes only. A ceiling near today's total (for example ₹700–800) lets it move about ₹80 a day.
2. Start in **Proposes only** for a week and approve by hand; switch to **Applies inside limits** after.
3. The decisions today rest on **qualified leads only**: no sale or visit is linked to an ad lead yet.
   Once the sales ledger and the Purchase events are live, the same rules use cost per sale and ROAS.
4. The numbers above use proxies for budget and learning; the real run reads them from Meta and may
   skip a change while an ad set is still learning.
