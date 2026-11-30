# Creative learning (M3): dry run on Stone eXpert

Date: 2026-11-24. Read-only on prod (every statement in a `READ ONLY` transaction), no Meta call, no model call
(spend USD 0). Counts and ad names only. Script: `scripts/meta-creative/dry-run.ts` (the module's own repository
queries and pure functions; look-back 180 days; minimum sample 20 leads, 3 outcomes).

## What prod has and what it lacks

| Input | On prod today | Used as |
|---|---|---|
| Ads with daily spend (`meta_ad_insights_daily`, level ad) | 79 ads, 374 ad-weeks, about ₹1.31 lakh spend in 180 days | spend, views, clicks per ad and week |
| Ad leads (`meta_ad_attributions`) | 1,955 (ad, lead) pairs in VentaIQ | leads per ad, then the lead funnel (qualified, visit, won) |
| Chat referral text (click-to-WhatsApp) | 8 ads carry headline, text and media type | tags with standing **source** |
| Lead-form ads | 31 ads | destination **source** (lead form) |
| Ads made in VentaIQ's builder | 0 (one draft, never sent) | none |
| Sales ledger (S1), truth cards (D1), M0 person links, lost reasons | not on prod yet (branch only) | proxies below |
| Meta reach / frequency | not stored (no token here) | the tired check falls back to click rate and leads per 1,000 views |

Proxies, dry run only: "sales" = the 104 entries of the form *New Form For Dispatch to customer* (family = its
category field, no amounts); stock = unknown for every lot (no truth cards); junk = only quality flags (none set) and
lost reasons (table missing), so **junk is 0 here and says nothing**.

## Tags and their standing (79 ads)

| Tag | From source | Read by a rule (ai) | Not known |
|---|---|---|---|
| Format | 6 (referral media type) | 52 (ad name: "Video", "Carousel") | 21 |
| Destination | 39 (8 referral, 31 lead form) | 26 (ad name: "Lead", "OTP") | 14 |
| Hook (first line) | 8 | – | 71 |
| Hook type, offer, language | – | 8 (text rule) + 7 hook types from names | 64 to 71 |
| Product family | – | 5 (text rule) | 74 |
| Product (one lot) | – | 0 | 79 |

Today most ads are known only by their name. The family shown is known for 5 ads. Switching on the optional
picture read (Settings → *Read the ad picture with AI*, about 20 pictures per run) or a person confirming tags in the
table would fill this; a Meta token would fill format, text and call to action as **source** for all 79.

## What can be said today

Only 10 of 79 ads have 20 or more VentaIQ leads; 36 ads have any lead at all; 75 ads are stopped (no spend in the
last two weeks). Recorded sales on ad leads: 2. Visits: 3 ad leads. So:

- **Sales by creative: not enough data yet** for every ad and every attribute (2 sales).
- **Qualified leads by creative** (correlations, not causes; ads ran at different times, places and budgets):

| Group | Ads | Leads | Qualified | Against the other ads |
|---|---|---|---|---|
| Opens WhatsApp | 8 | 1,536 | 336 | clearly better |
| Opens a lead form | 57 | 419 | 54 | clearly worse |
| Video | 55 | 1,174 | 321 | clearly better |
| Carousel | 2 | 48 | 3 | clearly worse |
| Opening with a problem line ("Avoid expensive marble mistakes") | 3 | 1,121 | 312 | clearly better |
| Opening with a stock line ("… 34 slab ready") | 2 | 48 | 3 | clearly worse |
| Opening with a quality line | 6 | 303 | 32 | clearly worse |
| Written in Hinglish | 5 | 415 | 24 | clearly worse |
| Showing Alaska Granite (by text) | 4 | 69 | 5 | clearly worse |
| Showing Alaska Granite + Italian Marble, one image ad | 1 | 346 | 19 | not enough data (one ad never decides an attribute) |

Read with care: the "clearly better" rows are mostly the three *ZONE 4 — WEST INDIA* / *ZONE 1 — NORTH INDIA* video
ads (1,121 leads, 312 qualified), which ran longest. Format, opening line, language and destination move together in
these ads, so the data cannot tell them apart. The honest summary is "the long-running WhatsApp video ads with the
mistakes hook went with more qualified leads than the rest", not "video works".

- **Per ad, against the others**: *🟣 ZONE 4 — WEST INDIA* (709 leads, 212 qualified) clearly better; *🔵 ZONE 1 —
  NORTH INDIA - Copy* (277, 63) and the second *ZONE 4* ad (135, 37) leaning better; *Alaska+Italian Premium — LAL
  v2* (346, 19) clearly worse; *PREMIUM CITIES ADS 01 - Copy* (two ads, about 50 leads each, 0 and 3 qualified)
  clearly worse; *WC | Ad3 Lot Carousel* (41, 3) leaning worse; 69 ads: not enough data yet.
- **Tired**: 2 running ads are *tiring* (one sign): *Alaska+Italian Premium — LAL v2* (click rate 1.32% → 0.93%) and
  one *🟣 ZONE 4 — WEST INDIA* ad (leads per 1,000 views 2.36 → 1.53). None is *tired*: frequency is unknown without
  a token, so the stricter rule needs both signs.
- **Variety**: 2 ad sets with running ads; none flagged (1 of 3 pairs alike in *🟣 ZONE 4 — WEST INDIA*). Missing kinds
  suggested there: carousel, a problem-line opening in the other ad set, a family that sells (Alaska Granite, Italian
  Marble) shown by name.
- **Junk by creative**: nothing to say yet (see proxies).

## Three example proposals (from the dry run, as the module wrote them)

All three are open briefs; none was drafted, published or sent. Every line passed the claims check (no line removed).
The ₹ prices are the lots' list prices on record; "orders delivered" counts the dispatch-form proxy here and the sales
ledger once S1 is live.

**1. New ad: cappuccino white (Alaska Granite - Block 5/211)**
Reason: Alaska Granite sold 60 times in the sales record, and this lot has a photo (stock not on record). No current
ad shows it. Ads opening with a problem line went with a clearly better qualified rate (312 of 1,121 leads); this
brief opens with what the records back, so a person can rewrite the opening that way.
Brief: video (best format by qualified rate), click-to-WhatsApp. Text: "cappuccino white (Alaska Granite - Block
5/211) at ₹219 per sqft. / 104 orders delivered so far. / 42 customer visits so far. / Message us on WhatsApp for photos
and the rate for your area." To do: shoot a short video of the lot; check stock before it runs.

**2. New ad: caraman Grey (Italian Marble - Block 3/1371)**
Reason: Italian Marble sold 20 times; lot has a photo, stock not on record; same opening note. Text at ₹325 per sqft,
same proof lines. Same to-dos.

**3. Refresh: Alaska+Italian Premium — LAL v2**
Reason: this ad may be tiring: click rate fell from 1.32% to 0.93% (346 leads, 19 qualified). No product of this ad is
known (family read from text only, no lot), so the brief asks for a new picture or video in Ads Manager rather than
naming a lot. The other refresh is the *🟣 ZONE 4 — WEST INDIA* ad above.

No pause proposal: no running ad is both clearly worse and junk-heavy, and junk cannot be measured on prod yet.

Lines the best sellers use (P8 mining, `docs/ai/mined-sales-examples-stone-expert.md`) are not in these briefs: the
module reads only *approved* playbook lines (P9 `playbook_items`, status active) and none is approved on prod. The
mined candidates (e.g. sharing the exact rate per sqft ex-factory when asked; stating that the business is only in
Kishangarh) wait for gate G3.

## What it takes to say more

1. S1 on prod with amounts (S3): sales and sale value per creative instead of 2 sales.
2. A Meta token (M1 / owner): creative fields, call to action and weekly reach / frequency for all ads; the tired check
   then uses frequency.
3. Tags: confirm the family shown for the 10 ads with the most leads (table → click a tag), or switch on the picture
   read.
4. Clearly different creatives running at the same time in one ad set, so format, opening line and destination stop
   moving together.
