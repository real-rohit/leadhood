# What Stone eXpert's best sellers do: mined from real chats and calls

Date: 2026-11-24. Package P8 of chat brain v3. For the owner, gate G3.
Nothing here is live. Every line below is a **candidate**: you decide which ones the AI may use.

Source: Stone eXpert's own WhatsApp chats written by staff (June to November 2026) and 9,333 call transcripts.
Read by Claude Haiku 5.5, counted by code. Total cost: **USD 2.90**.
Data files: `scripts/ai-eval/mining/out/stone-expert/` (anonymized). How it was made: `scripts/ai-eval/mining/README.md`.

**How to read the numbers.** "Success" means the lead reached *Visit Planned* or later (video call, factory visit, material selection, negotiation, closing, Won). "Lost" means *Lost* or *Not Interested*. Every number is a **correlation**: it shows what appears together with good outcomes, not what causes them. Leads are not shared out at random, so a person with a higher rate may simply get easier leads.

## 1. The best findings first

| # | Finding | Evidence |
|---|---|---|
| 1 | **On the phone, when a customer wants to see the stone, the answer that works is: send photos now, then offer a video call or a visit with a date.** It is the objection most often turned into a next step. | Raised in 404 calls; 220 of 401 answers (55%) were followed by an agreed next step (99 visits, 28 video calls, 89 "send photos"). |
| 2 | **Sending photos or videos of stone is the strongest chat pattern.** It appears in 3 out of 4 chats that reached a visit, and in 4 out of 10 that were lost. Same direction in every segment. | 191 of 257 success chats vs 156 of 384 lost chats (all segments). Home Buyer 87/118 vs 96/205. |
| 3 | **"Not now / after Diwali" is the most common objection, and the answers that keep the lead alive fix a date.** "I'll call you after Diwali" plus WhatsApp details works; a bare "okay, thank you" ends the lead. | Raised in 1,598 calls; 358 answers (23%) followed by a next step (136 call-backs, 113 photos on WhatsApp, 104 visits). |
| 4 | **"Price is too high": offer a cheaper range (for example Alaska granite from about ₹120), send rates and photos, or invite a visit. Quoting a fixed rate and saying it cannot change goes nowhere.** | Raised in 482 calls; 97 of 470 answers (21%) followed by a next step. |
| 5 | **"Busy, call later": ask for a time and confirm it.** "Kal kitne baje tak call kar sakte hain?" works; "okay sir" alone does not. | Raised in 306 calls; 166 of 297 answers (56%) followed by a next step, mostly agreed call-backs (133). |
| 6 | **The top sellers' WhatsApp chats are short and visual. The selling happens on calls.** In their chats that reached a visit they mostly open with a product card or photos, give an exact rate per sqft when they give one, and rarely ask for the visit in writing. | Home Buyer top two: 16 of 28 chats opened with catalogue or photos; 24 of 28 had no next-step ask in the chat. Builder: 16 of 20 had no ask in the chat. |
| 7 | **Giving a rate early in chat sits with success, not with loss.** A price word in the first two staff messages: 18% of success chats vs 9% of lost chats. | 45/257 vs 33/384 (all segments); Home Buyer 24/118 vs 16/205. |
| 8 | **Freight questions are poorly answered today.** Only 16% of freight answers led to a next step. The ones that worked gave a concrete figure or load size, or a clear WhatsApp / visit offer. | Raised in 262 calls; 42 of 259 answers followed by a next step. |

Two patterns that look like findings but are not:
- *Following up after silence* is more common in lost chats (74 of 384 vs 34 of 257). That is because lost chats are the ones where the customer went silent; it does not mean follow-ups hurt.
- *Asking for a visit or video call* is more common in success chats by construction (that is how a visit gets planned). Marked as "outcome-adjacent" in the data and not counted as a finding.

## 2. Who sells best, per customer type

Ranked by share of decided chats that reached a visit or later, using a cautious score (Wilson lower bound) so that a small lucky record does not win. A person needs 10 or more decided chats; a customer type needs two such people.

| Customer type | Decided chats (success / lost) | Top person (decided, rate) | Close behind | Rankable? |
|---|---|---|---|---|
| Home Buyer | 370 (125 / 245) | Sales S.N. (23, 70%) | Sales P.K. (20, 70%), tied | Yes |
| Builder / Project | 98 (62 / 36) | Sales S.N. (28, 75%) | Sales I. (18, 78%), tied | Yes |
| Reseller / Dealer | 82 (52 / 30) | Sales S.N. (18, 94%) | Sales C. (24, 88%) | Yes |
| Customer type not set | 251 (51 / 200) | Sales C. (50, 30%) | Sales I. (26, 31%), tied | Yes |
| Architect / Interior Designer | 15 | | | **Too small** |
| International Buyer | 22 | | | **Too small** |
| Marble Fitter, Indian Exporter, Field Sales, Tiles upgrade | 1 to 8 each | | | **Too small** |

All staff, all types: Sales S.N. 61 of 87 (70%), Sales C. 75 of 161 (47%), Sales I. 30 of 62 (48%), Sales P.K. 29 of 79 (37%), Sales P. 78 of 292 (27%).

By lead source within a type, only Home Buyer × Meta ads (176 chats), Home Buyer × WhatsApp direct (161) and Reseller × Marketplace (53) are big enough to rank. By product family, Home Buyer × Italian, × Granite and × Indian marble can be ranked; the rest are too small. Full tables: `staff-ranking.json`.

Read with care: Sales P. handles by far the most chats (292), many of them cold ad leads, and outcomes are stages that staff set themselves in the app. A person who marks leads Lost quickly will look worse than one who leaves them open.

## 3. How the top sellers sell (candidate guidance)

From the success chats of the top person (or the tied top two) in each rankable type. Full counts and quotes: `top-seller-patterns.json`.

**Home Buyer (Sales S.N. + Sales P.K., 28 chats):**
- Open with a product card or photos (16 of 28), or a short greeting (8). Only 1 opened with a price.
- When price is given it is an exact rate per sqft, often in the first reply (11 of 28); never a vague "best price".
- Questions, when asked: use or room first, then stone type or colour, then area.
- The visit is rarely asked for in chat (4 of 28); one agreed ask was "1 hour me mai aapko video call kar ke White Italian Marbles dikhata hu".

**Builder / Project (Sales S.N. + Sales I., 20 chats):**
- Short greeting ("Hi sir", "Good afternoon sir") in 10 of 20; product cards or photos in 7.
- First question is often the area in sqft (4 of 20).
- Price is an exact rate per sqft when given (5 of 5), for example "INR 88 / sqft".
- The visit ask, when made (4 of 20), is plain: asking when the customer will come, or asking them to plan a visit.

**Reseller / Dealer (Sales S.N., 15 chats):**
- Opens with a concrete stone card (name, block, rate per sqft, slab count) in 10 of 15.
- Gives the rate in the first reply in 7 of 15.
- Visit asked in 2 of 15; one customer agreed and asked what time to reach Kishangarh.

**Customer type not set (Sales C. + Sales I., 12 chats):** too thin to give guidance beyond "short, polite, answer the question asked".

The phone answers in section 4 are the richer source for objections; the chats show almost no objection handling (fewer than 3 answered objections per type).

## 4. Objections on calls and the answers that were followed by a next step

From 4,511 usable transcripts on buyer leads (300+ characters): 3,336 were real sales talks, 331 of those were left out for honesty (section 8), leaving 3,005 calls. "Next step" means the customer agreed, in the same call, to a visit, a video call, photos or rates on WhatsApp, a call-back, a sample or an advance. Words are as spoken. Full list with more examples: `call-objections.json`.

| Objection | Times raised | Answers followed by a next step | What worked | Example words (as spoken) |
|---|---|---|---|---|
| Not ready yet / after a festival | 1,598 | 358 of 1,565 (23%) | Accept, fix the call-back date, send details on WhatsApp now | "ठीक है सर, मैं दिवाली के बाद आपसे कनेक्ट करती हूँ फिर वापस।" |
| Price too high | 482 | 97 of 470 (21%) | Offer a cheaper range or stone, send rates and photos, or invite a visit | "अलास्का … 120 से स्टार्ट"; "रेट एंड पिक्चर" on WhatsApp |
| Wants to see it physically | 404 | 220 of 401 (55%) | Photos first, then a video call or a visit with a date | "अच्छा कब का है प्लान अपना?"; "WhatsApp वीडियो कॉल के थ्रू कर सकते हैं सर आप?" |
| Busy, call later | 306 | 166 of 297 (56%) | Ask for a time, confirm it | "Kal kitne baje tak call kar sakte hain?"; "Main karti hu sir 3:30 baje call aapko." |
| Freight / distance | 262 | 42 of 259 (16%) | Give a figure or load size; say you are the manufacturer; send location | "सर लेकिन आपको क्वालिटी भी अच्छी मिलेगी और रेट भी अच्छा मिलेगा।" |
| Shade or quality doubt | 212 | 80 of 210 (38%) | Send photos of the actual lot; ask for a reference picture; invite a visit | "reference picture" … "photo bhej do" |
| Comparing other sellers | 144 | 37 of 141 (26%) | Send rates and photos; say you supply direct from the factory; offer a visit or video call | "डायरेक्टली सप्लाई … फैक्ट्री" |
| Quantity too small | 124 | 27 of 122 (22%) | Send options anyway; check a nearby smaller lot; never just state a minimum | "फिर दो लोड का अगर मिला के देखेंगे" |
| Already bought elsewhere | 92 | 5 of 91 (5%) | Accept it warmly, keep the door open for the next need | "Kabhi bhi agar aapko … yaad kariyega" |
| Trust / is this genuine | 44 | 10 of 44 (23%) | Give something the customer can check (reference, photos, company name) | "Haan main aapko isi number par reference share kar deta hun" |
| Payment / advance | 31 | 13 of 31 (42%) | One clear rule: 30% advance against the proforma, or pay at the factory | "परचेज ऑर्डर का 30% एडवांस" |

What did **not** work, across types: a bare "okay sir / ji" that lets the customer end the call; quoting a fixed rate and saying it cannot move; stating a minimum quantity with no alternative; vague reassurance ("quality achhi hai") without proof; conflicting payment terms.

Calls ending with an agreed next step (of the 3,005 calls): photos or rates on WhatsApp 808, call-back 375, visit 230, video call 23, advance or order 18, sample 10.

## 5. Things done in chats that reached a visit versus chats that were lost

Counts on both sides. "Clear" needs a difference of about two standard errors and 15 or more chats on each side. Correlation only. Full table per type: `won-vs-lost-moves.json`.

| Move (staff, before the outcome) | Success chats | Lost chats | Read |
|---|---|---|---|
| Sent photos or videos of stone | 191 of 257 (74%) | 156 of 384 (41%) | Clear, every type |
| Sent 3 or more photos (measured by code) | 61 of 257 (24%) | 48 of 384 (13%) | Clear |
| A price word in the first two staff messages (code) | 45 of 257 (18%) | 33 of 384 (9%) | Clear (Home Buyer too) |
| Answered the customer's first question directly | 63 of 257 (25%) | 76 of 384 (20%) | Not clear overall; clear for Builder (15/48 vs 3/31) and Reseller (12/43 vs 1/19) |
| Asked about the need before giving a price | 56 of 257 (22%) | 106 of 384 (28%) | Not clear; for Resellers it sits with loss (4/43 vs 6/19) |
| First human reply within 15 minutes (code) | 31 of 257 (12%) | 50 of 384 (13%) | Not clear (most chats start with the AI or a template, see section 7) |
| Gave freight or delivery information | 11 of 257 | 10 of 384 | Too rare to read |
| Offered a discount | 3 of 257 | 3 of 384 | Too rare to read |
| Mentioned real past customers / deliveries | 2 of 257 | 3 of 384 | Too rare to read |
| Sent a voice note (code) | 12 of 257 | 10 of 384 | Not clear |

Price timing as judged by the model: in success chats, price was never given in 156 of 257 (61%); in lost chats in 300 of 384 (78%).

## 6. Example chats

60 full chats, 15 per rankable type, all ended in a visit or later (9 in a recorded Won), anonymized: `example-chats.json`. Picked for: by a top person first (36 of 60), a recorded win, an objection answered, a next step agreed, few AI lines. Each chat carries a one-line note of why it was picked. These are the candidates for "show the AI how our best people write" (plan section 3.2).

Many of these chats contain long runs of product cards sent from the app (stone, block, rate, slab count). That is how the staff actually sell on WhatsApp, so they are kept as they are.

## 7. What could not be learned, and why

| Gap | Size | Why |
|---|---|---|
| **Wins are almost never recorded on chat leads** | 21 Won among 310 success chats; 678 Won leads are imported old customers (left out, their chats are after the sale) | Staff mark "Visit Planned" but rarely move the lead to Won. So "success" here mostly means a *planned* visit, and across all leads there were only about 45 moves to "Factory Visit Done". We cannot learn what turns a visit into an order. |
| Most chats never reach an outcome | 3,081 of 4,636 human-handled chats are still open | Left out of every comparison. |
| No time for the Lost stage | 329 of 542 lost chats | Their whole chat was read, including messages after the lead was given up. |
| Not real sales chats | 211 of 852 decided chats (25%) | Greetings only, wrong numbers, stray messages. Excluded by the model. |
| Short chats | 276 of 852 under 6 messages | Little to learn from. |
| Customer type not set | 251 of 852 decided chats | Shown as its own group; it mixes all kinds of buyers. |
| Small customer types | Architects (15 chats), International (22), Fitters, Exporters, Field Sales (under 10 each) | Too small to rank anyone or compare moves. |
| Product family | Guessed from words in the chat ("Italian", "granite", "Makrana"); 157 chats have none | Only 283 leads have products attached. |
| Untranscribed calls | 699 of 10,032 recordings | No transcript yet. |
| Too-short transcripts | 3,394 under 300 characters | Hello / not reachable / call back. |
| Calls with no lead | 1,099 | Cannot link to an outcome. |
| Outcomes for calls | 2,838 of 4,511 usable calls are on open leads | "Next step agreed in the call" is the measure; lead outcomes are shown but thin. |
| Outcomes are set by staff | Nearly all stage changes to Visit Planned / Lost are made by hand in the app | A person's rate depends partly on how they mark leads. |
| Speech-to-text errors | All calls | Some Hindi words are mis-heard; quotes are as transcribed. |

## 8. Honest selling: what was left out

- **Calls:** 331 of 3,336 sales calls were flagged and left out: 309 for a claim that could not be checked, 27 for pushing after a clear no, 8 for invented stock pressure. The "unverifiable claim" flag is broad (for example "best quality", "fully natural" without proof); you may want to see a sample before deciding whether such lines are acceptable.
- **Top-seller patterns:** 6 chats dropped (2 Home Buyer, 4 Builder), for example a thickness given as 18 mm in chat while the listing says 16 mm, and a rate without a clear unit.
- **Example chats:** 19 dropped across types (Home Buyer 8, Builder 7, Reseller 3, not set 1).
- No example or pattern above uses invented scarcity or deadlines.

## 9. What you decide at G3

Tick what the AI may use. Anything not ticked stays out.

- [ ] Section 4 answers as handbook entries (one per objection), with their example words.
- [ ] "Photos first, then video call or visit with a date" as the default move when a customer wants to see the stone.
- [ ] "Always fix a call-back time" when a customer says not now or busy.
- [ ] Giving an exact rate per sqft early when the customer asks (sections 1.7 and 3).
- [ ] The 60 example chats as style examples for the AI (or pick a subset).
- [ ] Should a "fully natural" / "best quality" style claim be allowed when it is true for the lot? (Today such calls were left out.)
- [ ] Ask staff to move leads to Won and Factory Visit Done, so the next run can learn what turns a visit into an order.

## 10. Re-running

The scripts are read-only against prod, cache every answer, and show the cost before spending. Dry run, then full run (needs the API key from `backend/.env`):

```bash
cd scripts/ai-eval/mining && node run-all.mjs --dry-run
```

```bash
cd scripts/ai-eval/mining && env -u ANTHROPIC_BASE_URL node --env-file="../../../backend/.env" run-all.mjs --budget 20
```

Raw pulled data stays in `scripts/ai-eval/mining/.cache/` on the machine that ran it (git-ignored, contains names and phones). Delete it when the review is over.
