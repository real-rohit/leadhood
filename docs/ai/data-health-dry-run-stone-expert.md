# Data health dry run: Stone eXpert (main org)

Date: 2026-11-24. Package S4. Prod read-only (`default_transaction_read_only=on`), counts only: no names, no
phones. Nothing was written to prod. Raw pulls (city spellings with counts, one week of texts) were read in a
local scratch folder and deleted after counting. Model spend for this dry run: USD 0 (see section 4).

Live (not deleted) leads: **76,857**.

## 1. Duplicate report

| | Count |
|---|---|
| Phones with two or more leads (any) | 2,248 phones, 4,626 leads |
| …of which all leads are deals of one chat (Deal #2 after Won and the like: not duplicates) | 2,068 phones |
| **Duplicate groups: same phone in different chats** | **180 groups, 366 leads** (largest group: 3) |
| Leads with no real phone on the lead or its chat | 185 |

The background number (2,251 phones / 4,632 leads, measured earlier the same day) counted every lead sharing a
phone. Most of those are repeat deals of one customer in one chat, which the app creates on purpose. The real
merge candidates are the 180 groups. Merging waits for S2's merge service; the page shows the action disabled
with the reason until then.

Likely duplicates by name + city need normalised cities first (section 2), so they are counted after the
resolver runs; not counted here.

## 2. Normalisation coverage

### City (typed in facts / extracted data / customer data / AI memory, keys `city`, then `location`)

| | Leads |
|---|---|
| Leads with a city text | 20,023 (2,222 distinct spellings) |
| Text says nothing ("unknown", "N/A", a pin code…) | 36 |
| Mapped by the built-in list only (renamed / double-spelled cities: Bengaluru, Gurugram, Mumbai…) | 4,952 (4,921 said, 31 inferred) |
| "Suggest names from my data": groups of spellings with 3+ leads | 457 groups, 418 not on the list yet |
| **If the owner accepts those 418 names** | **18,732 mapped (18,562 said, 170 inferred) = 93.6%** |
| Left for the model | 1,255 leads, 1,046 distinct values → about 9 Haiku calls (about USD 0.05) |

Fuzzy matching was tightened during this dry run: one-letter differences in short names are often two real
towns (Nagaur / Nagpur, Raipur / Jaipur). Only names of 7+ letters with the same first two letters count as a
spelling slip; the rest go to the model, whose new names wait for the owner as "proposed".

### Customer type

| | Leads |
|---|---|
| Customer type set (`segment_id`) | 69,239 (548 set by staff → standing confirmed; the rest set by the AI → inferred) |
| No customer type, but a type typed in free text | 111 (resolver maps them to the org's 14 customer types) |
| No customer type and no text | 7,507 |

### Lead source

| Source on the lead | Leads | Normalised |
|---|---|---|
| `easystone` | 65,508 (85%) | **not a known source**: old import label; the owner decides (map to Import, or keep as Other "easystone") |
| whatsapp, import, meta_form, indiamart, meta_ctwa, instagram, manual, messenger, web_capture, comments | 11,349 | said (exact) |

## 3. Other checks

| Check | Count |
|---|---|
| Stage changes with no activity (current stage ≠ stage of the last stage-change entry) | 62 |
| Leads with at least one stage-change entry | 12,694 |
| Form entries pointing at a deleted lead | 1 |
| Sales unlinked / without value | n/a on prod: the S1 sales ledger is not deployed; run the check after it is |

Stage writers that left no activity (fixed in S4, see `modules/data-quality/README.md`): AI agent opt-out
(STOP) and cancel request. The 62 rows can be repaired one by one from the page ("Write the history entry").

## 4. Phones the old variants treated differently

| Shape of `leads.phone` | Leads | Old behaviour (kept exactly) |
|---|---|---|
| Meta PSID / email id (14+ digits without "+", or `email:`) | 63 | form matcher took its last 10 digits; lead matcher refused it |
| `+` and 10 digits (foreign number, rule of 2026-10-30) | 50 | all variants match on the 10 digits |
| 8 or 9 digits | 0 | form matcher matched, lead matcher did not |
| 1 to 7 digits, letters in the number | 0 / 0 | - |
| Empty | 123 | - |

No stored number matches differently after the change (proved by `shared/utils/phone.util.spec.ts`); the 63
platform ids are the only place where two variants disagreed, and both still behave as before.

## 5. What the structuring job would propose (week 16–22 Nov 2026)

Sources read: lead notes, call summaries, text and voice messages in WhatsApp groups without a group action
(477 of 501 groups), photos in those groups.

| Source | Texts | Pass the code filter | Filter's guess |
|---|---|---|---|
| Lead notes | about 100 | 58 | sale 58, payment 7, visit 1 |
| Call summaries | 964 (avg 41 characters) | 5 | payment 3, complaint 1, visit 1 |
| Group messages | 29 | 14 | sale 10, dispatch 4, payment 1 |
| Voice notes (transcripts) | 6 | 0 | - |
| Photos (bills) | 65 | not read (photos are off by default; one photo-model call each) | - |
| **Total** | about 1,165 | **77** | → 4 Haiku calls a week (about USD 0.02) |

The model step was **not run** in this dry run: the local checkout has no Anthropic key and the org's key on
prod is encrypted. The filter numbers above are upper bounds; the model drops plans, quotes and chatter (`none`)
and every low-confidence answer, so the proposals a person sees would be fewer than 77. To get the real number:
Data health → Found in notes → turn the job on for one night, or `run_structuring_job` with `callModel: true`
(dry run, about USD 0.02).

## 6. Proposed next steps for the owner

1. Data health → Clean lists → City → "Suggest names from my data", accept the right names (418 groups).
2. Decide what `easystone` means as a lead source.
3. Map cities and customer types ("Check what would be mapped", then "Map now"; about USD 0.05).
4. After S2 is merged: review the 180 duplicate groups.
5. Optional: switch on the nightly structuring job.
