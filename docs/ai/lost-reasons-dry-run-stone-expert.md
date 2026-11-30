# Lost reasons: backfill dry run, Stone eXpert (2026-11-24)

Chat brain v3 package P14. **Dry run only: nothing was written to prod.** Prod was read with
`default_transaction_read_only=on`; the export stayed in the session scratchpad and was deleted after this report.
This file holds counts only (no names, phones or message text).

## What was read

Every Stone eXpert lead in a stage of kind `lost` (Lost 4,080, Not Interested 575, Vendor / Supplier 42), with:
the last stage-change note, the follow-up-cap marker in `customer_data`, the last 2 call notes, the last 2 lead
notes and the last 6 chat messages.

**Finding first:** there is no stored lost reason today. The stage-change note is almost always system text
("Stage updated to Lost": 1,780; "Lead created automatically via incoming WhatsApp message": 1,972); only 110
stage changes carry a `reason` in metadata, all system ones. What a person wrote lives in call notes (1,438 leads)
and lead notes (557 leads), and in the chat itself. So "4,045 lost leads with a free-text reason" is really
"4,045 lost leads whose reason has to be read out of notes and chat".

## Method

1. System facts decide first: opted out (STOP) → `other` with "opted out" (never win back); vendor stage →
   `just_browsing`; window closed with no phone, or the follow-up cap with no reply → `no_response`.
2. Code reader (`lost-reasons.util.ts`, English / Hinglish / Hindi words) on staff text (call notes, lead notes),
   then on the customer's own messages; a chat where the customer never wrote → `no_response`.
3. What is still unclear goes to one Claude Haiku 5.5 call each. In this dry run only a random **150** of them
   were read, to estimate the split; the real backfill would read all.

Script: `backend/src/modules/followups/context-v3/cli/lost-reasons-backfill.ts` (export SQL below).

## Result

Total lost leads in the export: **4697**. Decided without a model: **1247** (26.5%). Unclear: **3450**; a random **150** of them were read by claude-haiku-5-5 to estimate their split (0 calls failed). Model spend: USD 0.268; classifying every unclear lead would cost about USD 6.16.

### How the decided ones were decided

| Source | Leads | Share |
|---|---:|---:|
| code: customer never wrote | 750 | 16.0% |
| code: customer messages | 167 | 3.6% |
| system: opted out (never win back) | 112 | 2.4% |
| code: staff notes | 101 | 2.2% |
| system: window closed, no phone | 75 | 1.6% |
| system: vendor / supplier stage | 42 | 0.9% |

### Proposed reasons

| Reason | Decided by code / system | Model sample (of unclear) | Projected over all lost leads |
|---|---:|---:|---:|
| Price too high (win-back can use) | 127 | 0 (0.0%) | ~127 (2.7%) |
| Bought elsewhere | 11 | 0 (0.0%) | ~11 (0.2%) |
| We do not have it (win-back can use) | 3 | 2 (1.3%) | ~49 (1.0%) |
| Shade or design not right (win-back can use) | 1 | 0 (0.0%) | ~1 (0.0%) |
| Freight or distance (win-back can use) | 10 | 0 (0.0%) | ~10 (0.2%) |
| Not now (later) | 15 | 2 (1.3%) | ~61 (1.3%) |
| No response | 892 | 64 (42.7%) | ~2364 (50.3%) |
| Budget or project cancelled | 12 | 0 (0.0%) | ~12 (0.3%) |
| Quality or trust | 10 | 0 (0.0%) | ~10 (0.2%) |
| Just browsing | 54 | 19 (12.7%) | ~491 (10.5%) |
| Other | 112 | 63 (42.0%) | ~1561 (33.2%) |

Model confidence on the sample: high 34, medium 37, low 79.

Leads a later change could win back (price, not stocked, shade, freight): about **187** (4.0%).

## Read this with care

- The projection spreads the 150-lead model sample over all 3,450 unclear leads; the sample error is about ±8
  points on the larger shares (no response, other) and the small shares (not stocked, not now) are too rare in the
  sample to read.
- 79 of the 150 model answers were low confidence: the chat simply does not say why. Those should stay "other" until
  staff confirm; the app shows them as an AI guess.
- "Customer never wrote" (750) is counted as no response; some of these are form or IndiaMART leads whose talk was
  on the phone, so a call-note reason (if any) would be better. The real backfill reads call notes first.
- Win-back can only use price, not stocked, shade and freight reasons: about 187 leads here. Most lost leads are not
  win-back material by reason; the bigger lever is the follow-up itself (no response is half of all losses).

## What a real backfill would do (needs the owner's OK)

Classify all 3,450 unclear leads (about USD 6.16 on Haiku 5.5), write rows to `lead_lost_reasons` with
`source = 'backfill'` (never over a staff answer), snapshot the products and prices from deal memory and
`lead_products`, and leave them unconfirmed for staff to check on the Win-back page → Lost reasons.

## Export SQL (read-only)

```sql
set default_transaction_read_only=on;
select json_build_object(
  'id', l.id, 'stage', s.name,
  'note', (select a.description from lead_activities a where a.lead_id=l.id and a.type='stage_change' order by a.created_at desc limit 1),
  'marker', l.customer_data->>'NO_RESPONSE_FOLLOWUP_CAP',
  'call', (select string_agg(left(a.description, 300), E'\n') from (select description from lead_activities a where a.lead_id=l.id and a.type='call' order by a.created_at desc limit 2) a),
  'notes', (select string_agg(left(n.content, 300), E'\n') from (select content from lead_notes n where n.lead_id=l.id order by n.created_at desc limit 2) n),
  'chat', (select string_agg(x.line, E'\n' order by x.created_at) from (
      select m.created_at, upper(m.sender_type::text) || ': ' || left(m.content, 160) as line
      from messages m where m.conversation_id = l.conversation_id and m.is_internal = false and m.deleted_at is null
        and m.sender_type in ('customer','user','ai') order by m.created_at desc limit 6) x)
)::text
from leads l join lead_stages s on s.id=l.stage_id
where l.organization_id = '<org id>' and l.deleted_at is null and s.kind = 'lost';
```
