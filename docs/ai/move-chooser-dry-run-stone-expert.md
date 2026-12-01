# Move chooser (P13): offline check on Stone eXpert's past chats

Date: 2026-11-24. Package P13 (`backend/src/modules/learning/bandit/`). Read-only pull from prod; no model
calls (spend USD 0). No customer names, phone numbers or message text were pulled: one row per chat with a
hashed chat id, the time of the first staff reply, the customer type label and yes / no features. The raw
pull was deleted after this run.

## 1. What was run

- **Chats:** 8,005 Stone eXpert chats whose first staff reply was between 9 June and 24 October 2026, each at
  least 31 days old, with a lead. Vendor / supplier and auto-reply / greeting chats left out.
- **Two example groups**, built from P8's mined patterns (`docs/ai/mined-sales-examples-stone-expert.md`,
  findings 2, 6 and 7). In the past nobody chose these approaches at random; the "approach" of a chat is
  what staff actually did in their first two replies:
  1. **Opening.** A = photos or a video in the first two replies; B = text only in the first two replies.
  2. **Price timing.** A = a rate in the first two replies (₹ / Rs / per sqft / "rate" with a number);
     B = no rate in the first two replies.
- **Rewards**, as the live job computes them (`decideRewards`): fast = the customer replied, sent a photo,
  or the lead moved to a "planned / scheduled" stage within 48 hours ("answered the question" needs ledger
  tool events, which these older chats do not have); slow = a visit stage, a proforma sent or a won stage
  within 30 days.
- **Method:** replay with rejection sampling (Li et al., WSDM 2011). Chats are streamed in time order. For
  each chat the chooser picks A or B from what it knew that day (rewards counted only once their window
  had passed, discounted with a 60-day half-life, buckets by customer type with fallback to all chats at
  20 chats per approach), with the default settings (exploration limit 10%, default = the more common
  approach, B in both groups). The chat is kept only when its real approach matches the pick; kept chats
  teach the chooser. Script: `backend/src/modules/learning/bandit/cli/move-chooser-replay.ts` (same core
  code as the live chooser). A second run used a 50% exploration limit for comparison.

## 2. What the chooser would have learned (exploration limit 10%)

Numbers are the chooser's own estimate at the end of the replay (posterior mean of the combined reward:
30% fast + 70% slow), with the kept chats behind each.

| Group | Customer type | A (chats, estimate) | B (chats, estimate) | Leaning |
|---|---|---|---|---|
| Opening | All chats | 203, 0.120 | 1,114, 0.144 | slightly B |
| Opening | Home Buyer | 30, 0.210 | 442, 0.215 | none |
| Opening | Reseller / Dealer | 44, 0.157 | 80, 0.068 | A |
| Opening | Type not set | 103, 0.129 | 336, 0.094 | A |
| Price timing | All chats | 466, 0.147 | 959, 0.105 | A |
| Price timing | Home Buyer | 195, 0.195 | 354, 0.163 | A |
| Price timing | Reseller / Dealer | 59, 0.185 | 81, 0.090 | A |
| Price timing | Builder / Project | 41, 0.130 | 88, 0.107 | slightly A |

How its picks moved (kept chats per quarter, A / B):

- Opening: Q2 0 / 330, Q3 175 / 369, Q4 28 / 415. It leaned to A for a while in Q3, then back to B.
- Price timing: Q2 1 / 329, Q3 293 / 416, Q4 172 / 214. Once enough rewards came in (Q3) it moved its
  weight to giving a rate early and kept it there.

With a 50% exploration limit it kept more chats (1,914 and 2,549) and reached the same leanings, more
strongly for price timing (Home Buyer A 0.210 vs B 0.076).

## 3. What the report would say (all logged chats, same rules as the live report)

A verdict needs at least 20 chats with a known result per approach, at least 5 successes in the better one
(10 in both together), and a difference of about two standard errors.

**Price timing**

- Overall: "A is doing better overall: 210 of 520 vs 2207 of 7485 replied or took a next step."
- "A is doing better for home buyer: 116 of 221 vs 1017 of 2462 replied or took a next step."
- "A is doing better for reseller / dealer: 27 of 63 vs 191 of 935 replied or took a next step."
- "B is doing better for builder / project: 211 of 554 vs 9 of 43 replied or took a next step."
- Visit, quote or sale: not enough data yet in any group (for example Home Buyer 3 of 221 vs 49 of 2462).

**Opening**

- Overall: "Not enough data yet" (photos first is rare in the first two replies: 213 chats; 66 replied, 5
  reached a visit, quote or sale, vs 2,351 and 119 of 7,792).
- "A is doing better for customer type not set: 36 of 108 vs 594 of 2679 replied or took a next step."
- Home Buyer, Builder, Reseller: not enough data yet.

The first run showed one weakness: "3 of 45 vs 18 of 953 reached a visit" passed the two-standard-error test
for resellers. A handful of lucky chats should not decide anything, so the rule now also needs 5 successes
in the better approach and 10 in total (unit-tested). That verdict is now "Not enough data yet".

## 4. How to read this

- **These are correlations, not causes.** In the past staff chose the approach themselves (often a rate
  early for warm leads who asked for it). The replay's kept chats are unbiased only for the chooser's own
  random picks; the history it learns from was not random. Live, the chooser assigns approaches itself and
  logs the probabilities, so its results will be a fair comparison.
- **Slow results are rare** (about 1.5% of chats reached a visit stage, quote or sale within 30 days), so
  most early learning comes from the fast signals. Judging a visit difference for one customer type needs
  hundreds of chats per approach; expect "Not enough data yet" on the slow result for weeks.
- **Stage-based rewards depend on staff moving stages.** Stone eXpert's "Visit Planned" and "Video Call
  Scheduled" count as agreed (fast); "Factory Visit Done" as a visit (slow), and the replay counted any
  visit stage. The live job counts only "visit … done / complete" stages as a visit.
- Price timing is the better first group to switch on: both approaches are common, and the leaning held
  across the quarter. Opening is useful only once photos in the first replies are used more.

## 5. Re-running

```bash
# 1. pull (read-only, prod; hashed ids and yes / no features only). The query sets the org id.
ssh -J coolify aws 'sudo docker exec -i $(sudo docker ps --format "{{.Names}}" | grep c93jmsq3e03iinv7ubcwjqxq | head -1) psql -U postgres -d postgres -At -F,' \
  < scripts/learning/move-chooser-replay-pull.sql > /tmp/features.csv
# 2. replay
cd backend && npx tsx src/modules/learning/bandit/cli/move-chooser-replay.ts /tmp/features.csv [capPercent]
rm /tmp/features.csv
```
