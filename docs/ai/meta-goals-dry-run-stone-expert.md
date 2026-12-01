# Meta goals dry run: Stone eXpert (package M1)

Date: 2026-11-24. Read-only SQL on prod (`set default_transaction_read_only=on`), main org only.
Counts only: no names, phones or ids. Nothing was sent to Meta and nothing was changed: there is no
Meta token on this machine, so live ad set goals were not read (see the end).

The readiness numbers come from the exact query the feature runs (`meta-goal-signals.ts`, rendered from
the code), with one change: prod has no `sales` table yet (S1 is not on master), so Purchase is the
lead funnel's won date only.

## Readiness for Conversion leads (instant-form ads)

| Check | Value | Meta's guidance | Result |
|---|---|---|---|
| Conversions API with a dataset | on, dataset set | needed | pass |
| Lead-form events Meta accepted, last 7 days | 20 (Lead 3, HighIntent 9, Disqualified 8) | at least daily | pass |
| Form leads from ads, last 28 days | 70 | at least 200 a month | **warn** |
| Qualified events sent to Meta, last 28 days | 8 | stage must be known to Meta | pass |

Per stage (form leads 28 to 118 days old = 912 leads, so each had its full 28 days):

| Stage | Reached within 28 days | Share | Median days | Reached in the last 28 days | Sent to Meta (28 days) | Readiness |
|---|---|---|---|---|---|---|
| Qualified | 295 | 32.3 % | 0.0 (2.1 for those after the first hour) | 12 | 8 | ready, 2 warnings |
| Visit | 1 | 0.1 % | n/a | 0 | 0 | not ready (too few, below 1 %, never sent) |
| Purchase | 1 | 0.1 % | 0.0 | 0 | 0 | not ready (too few, below 1 %, never sent) |

**Recommended stage: Qualified** (the only stage inside Meta's 1 % to 40 % with enough events).

Two warnings the owner should read before switching:

1. **Most "qualified" form leads are qualified by a rule at intake, not by a conversation.** 257 of
   the 295 reached a qualified-counting stage within an hour of the form fill; 210 of them by an
   automatic stage-progression rule moving them to "Qualified Lead". Only 38 (4.2 %) were qualified
   later, which matches the planner's "about 4 %". The readiness panel now shows this as the
   `instant` warning. If the rule qualifies on form answers, Meta learns "people who answer the form
   this way"; if the owner wants Meta to learn "people the team qualified", the rule should stop
   moving fresh form leads to Qualified Lead (owner decision, Parking lot).
2. **Volume is below Meta's 200 form leads a month** (70 in 28 days). Conversion leads still runs;
   Meta says it learns slower.

## Which ad types could move to which goal

| Ad type | Goal today (as built by VentaIQ) | Can move to | Why |
|---|---|---|---|
| Instant form | Most leads (LEAD_GENERATION) or Quality leads | Conversion leads (QUALITY_LEAD + dataset), stage Qualified | documented in Meta's lead ads guide; readiness passes with warnings |
| Click-to-WhatsApp | Conversations | nothing documented | Marketing API: lead campaigns allow Conversations only; no ad-set field ties the messaging dataset to optimisation |
| Messenger chat | Conversations | nothing documented | Messenger lead ads are being removed from the API (v24.0) |
| Instagram chat | Conversations | nothing | Meta: purchase optimisation "not available for Instagram" |
| Catalog | Link clicks | n/a | no lead stage |

Running ad sets (spend in the last 7 days, from the synced daily insights): **2**. In the last 28 days
1 of them brought form leads and 2 brought WhatsApp chats (one brings both). Ad sets with any form
lead in 28 days: 2; with any chat lead: 5. So the migration guide would list about **1 form ad set to
move** (if it runs on Most leads today) and **1 to 2 WhatsApp ad sets as "no better goal"**.

## What could not be checked here (needs a real token)

- The live `optimization_goal`, `destination_type` and `promoted_object` of each running ad set:
  the migration guide reads them from the Marketing API.
- Whether Meta accepts `promoted_object.pixel_id` with `QUALITY_LEAD` on this ad account (documented,
  not tried), and whether the dataset shows the Lead / Qualified / Visit / Purchase stages in Events
  Manager → Conversion leads (where the stage is chosen).
- Whether the ad account offers a purchase or qualified-lead goal for click-to-WhatsApp in Ads Manager
  (the API documents none; Meta's CAPI FAQ says purchase optimisation exists for WhatsApp and
  Messenger chat ads, without an API recipe).
