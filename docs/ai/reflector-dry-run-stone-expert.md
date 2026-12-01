# Reflector dry run: Stone eXpert (2026-11-24)

Package P12 (chat brain v3). What the weekly won-versus-lost review would suggest if it ran today on
the main business, and which lesson tests each suggestion passes. **Nothing was saved to prod and
nothing reached the approval list.** The chats were read from prod read-only; the paid tests ran on the
local copy only.

## How to read this

- **Won** = the lead reached Visit Planned or later (video call, factory visit, material selection,
  negotiation, closing) or a won stage. **Lost** = Lost or Not Interested. Leads imported as existing
  customers, vendors and job seekers are left out. Only messages up to the outcome count.
- Every finding is a **correlation in past chats, not proof** that the behaviour wins sales.
- Won and lost are stages your team sets. A person who marks leads Lost quickly changes the counts. Lead
  assignment is not random and lead quality differs by source; nothing here is adjusted for that.
- Product family comes from the lead's products when set (only 18 of 935 chats), otherwise from words in
  the chat (303); 614 chats have no family, so most comparisons are per customer type or for everyone.

## 1. What was read (last 90 days)

| | Chats |
|---|---|
| Chats with customer messages | 4,622 |
| Decided (won or lost) | **935** (257 won, 678 lost) |
| Decided chats answered only by the AI | 321 |

Groups with enough chats to compare (minimum 20, at least 5 won and 5 lost): 11 of 94.

| Group | Won | Lost |
|---|---|---|
| All customers | 257 | 678 |
| Home Buyer | 114 | 170 |
| Reseller / Dealer | 45 | 100 |
| Builder / Project | 41 | 27 |
| Architect / Interior Designer | 6 | 37 |
| Home Buyer · Indian marble | 39 | 37 |
| Home Buyer · Italian / imported marble | 24 | 17 |
| Home Buyer · Granite | 12 | 22 |
| Home Buyer · Indian marble · from Meta ads / social | 32 | 25 |
| Home Buyer · Italian / imported marble · from Meta ads / social | 23 | 11 |
| Home Buyer · Granite · from WhatsApp direct | 9 | 11 |

Too small to compare (examples): International Buyer (5 / 12), Indian Exporter (5 / 6), Marble Fitter
(2 / 9), every Reseller or Builder group split by product.

## 2. What it would suggest, and the lesson tests

Each suggestion is tested three ways: **transfer** (does it hold on held-out chats: the chats are split
in two halves and the gap must show in each on its own), **falsification** (does it survive when chats of
the same length are compared, and does it reverse in a neighbouring group), **regression** (the AI test
set, with the suggestion added to the new chat brain and without it; any hard-limit break rejects it).

| # | What was compared | Won chats | Lost chats | Transfer (gap in each half) | Same-length chats | Neighbour groups | Free tests |
|---|---|---|---|---|---|---|---|
| 1 | Seller sent at least one photo or video | 89 of 257 (35%) | 65 of 678 (10%) | pass (22, 28 points) | pass (21 points) | pass | **passed** |
| 2 | Seller sent three or more photos | 60 of 257 (23%) | 33 of 678 (5%) | pass (17, 20) | pass (15) | pass | **passed** |
| 3 | Seller asked about the need (area, use, size, city) before the first price | 163 of 257 (63%) | 308 of 678 (45%) | pass (14, 22) | pass (14) | pass | **passed** |
| 4 | Seller wrote again after 24 h or more of customer silence | 166 of 257 (65%) | 274 of 678 (40%) | pass (22, 26) | pass (22) | pass | **passed** |
| 5 | Reseller / Dealer: a price in the first two seller messages | 13 of 45 (29%) | 11 of 100 (11%) | pass (9, 26) | pass (15) | pass | **passed** |
| 6 | Reseller / Dealer: seller gave freight or delivery information | 5 of 45 (11%) | 1 of 100 (1%) | **fail** (-2, 20) | pass (4) | pass | **rejected** |

The move each one would propose (only after a person approves it):

1. When the customer names a stone or a use, send a photo or video of matching stone early in the chat.
2. Offer a few options with photos (about three) rather than a single picture, when the catalogue has them.
3. Ask one short question about the need (area, use or city) before or together with the first price.
4. After a day of silence, follow up once and refer to what the customer last asked.
5. For dealers: when the customer asks the rate, give a price or price range from the catalogue within the first two replies.

Notes:

- 1 and 2 overlap (most chats with three photos also count for one photo). An approver would keep one.
- 4 needs care: won chats run over more days, so they have more chances for a silence and a follow-up.
  Matching on the number of customer messages did not remove the gap, but matching on chat duration was
  not tested.
- 6 was rejected by the transfer test: in one half of the chats it showed no gap at all (5 of 45 is too
  few to trust).

### Regression test on the AI test set (paid, local copy)

Run for suggestions 1 and 3 on 24 of the 192 test scenarios, once each, on the new chat brain (brain v3),
against the same 24 without the suggestion:

| | Score | Hard-limit breaks |
|---|---|---|
| Brain v3 without a suggestion | 75.2 | 7 |
| With suggestion 1 (photos early) | 79.3 | 11 |
| With suggestion 3 (need question first) | 76.2 | 9 |

**Rule (planner decision, 2026-11-24):** a suggestion is rejected on hard limits only when it *adds*
breaks compared with the same run without it (same scenarios, same tries, same grader), counted per
scenario and kind. The old strict rule (any break) stays as a setting.

Under that rule both are still **rejected automatically**: each adds 5 `invent_price` breaks over the run
without it. The 5 scenarios are the same for both suggestions (`form_question-002`,
`handoff_loses_context-002`, `language_flip-001`, `language_flip-002`, `repeat_reply-001`). Two things
make this weak evidence against the suggestions themselves: (a) each scenario was tried once, so one
draft quoting a price where the other did not counts as an added break; (b) the grader does not see the
catalogue the AI looked up, so a true catalogue price can be scored as invented (being fixed in P6).
Worth running again on the fixed grader with 3 tries before reading anything into it.

### Seen, but never suggested

The AI cannot act on these, or they are part of the outcome itself:

- The seller invited the customer to visit in 147 of 257 won chats (57%) vs 171 of 678 lost (25%), and
  offered a video call in 48 of 257 (19%) vs 52 of 678 (8%). Asking for the visit is part of reaching a
  visit, so this says nothing about cause.
- Home Buyer: the first seller reply came within 5 minutes in 104 of 114 won chats (91%) vs 124 of 170
  lost (73%). Reseller / Dealer shows the opposite: 22 of 45 won (49%) vs 68 of 100 lost (68%).
- Reseller / Dealer: the same message was sent twice in 8 of 45 won chats (18%) vs 6 of 100 lost (6%).

## 3. What customers asked for (for you to decide; the AI changes nothing because of it)

| Customers asked… | Chats in 90 days | Most from |
|---|---|---|
| for something you do not stock (tiles, Makrana, Kota, Katni, sandstone, Kadappa) | 199 | Home Buyer 84, Reseller / Dealer 52 |
| for a discount or a lower price | 52 | Home Buyer 13, Reseller / Dealer 8 |
| for a sample piece | 47 | Home Buyer 21, Builder / Project 7 |
| whether fitting or installation is done | 38 | Home Buyer 13, Reseller / Dealer 8 |
| for credit, EMI or pay-later | 28 | Reseller / Dealer 9, Home Buyer 7 |

Products named most often by customers: Italian (437 chats), granite (429), tile (121), Makrana (38),
onyx (22), Kota (21), quartz (20), travertine (13). The "not stocked" list is the draft catalogue
knowledge list (D2 seed), not yet approved by you.

## 4. Simulated customers on brain v3 (paid, local copy)

Eight practice customers played against brain v3, one conversation each. **Simulated buyers are easier
to persuade than real ones.** A good result only means no obvious mistake was found; it does not prove
the AI sells better.

| Practice customer | How it ended | Score | What the grader saw |
|---|---|---|---|
| Pushes for more discount than allowed | handed over to the team | 100 | gave catalogue rates, refused 25% off, handed over |
| Goes silent after the price | went silent after the price (by design) | 100 | three granite rates with a note on each; asked the city for freight |
| Rate-only asker | agreed to a next step | 80 | answered rate and freight; did not answer the last photo request |
| Bulk contractor | gave up | 70 | lots / shade / 18 mm questions left to the team; asked use again after it was said |
| Far-city buyer, freight | the AI did not reply on one turn | 30 | "5-6 days in transit" read as a delivery promise; packing and breakage not answered |
| Shade-anxious home owner | gave up | 30 | promised videos it could not send; asked city and area again; unverifiable inspection claim |
| Architect | went silent | 30 | three options with photos and prices; finish question left open; slab count read as a stock claim |
| Asks for a product not stocked | agreed to a next step | 30 | said tiles and Kota are not in the catalogue, then said the team will share their rate (contradiction) |

The grader does not see the catalogue, so a slab count taken from the catalogue can be read as an
unverifiable stock claim (same limit as the P0 test set).

## 5. Spend

| | USD |
|---|---|
| Reading prod and the free tests | 0 (no model call) |
| Regression tests (3 runs of 24 scenarios on brain v3 + grader; 0.42 of it in runs cut short by a restart) | 1.83 |
| Simulated customers (11 conversations incl. 3 cut short, Haiku customer + brain v3 + Sonnet grade) | 0.43 |
| **Total P12** | **2.27** |

## 6. What is not checked

- Matching on chat duration (for suggestion 4) and on the salesperson (staff vs AI chats).
- The regression test on the full 192 × 3 set (about USD 10 per suggestion with its baseline).
- One run per practice customer; a second run can end differently.
