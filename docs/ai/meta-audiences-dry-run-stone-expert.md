# Meta audiences dry run: Stone eXpert (package M2)

Date: 2026-11-24. Org `e062021f-560c-4bf0-84c8-b45d1fb07cba`. **Read-only, counts only**: no names, phones or emails
were pulled or stored. Nothing was sent to Meta. Script: `scripts/meta-audiences/dry-run-counts.sql` (one read-only
query that prints a JSON of counts).

## How close this is to what the app will compute

Prod does not have the sales ledger (S1), the normalised values (S4) or the M0 tables yet, so the script uses
proxies where the app reads those tables:

| App rule (M2 code) | Proxy used on prod today |
|---|---|
| Buyer = a non-cancelled sale in `sales` in the last 730 days, or a lead in a Won stage | Lead in a Won stage, or a `customer_purchases` row |
| Buyer value = sum of exact (+ estimated) sale amounts in the main currency | `customer_purchases.value` > 0, else `leads.value` on a won lead |
| City / country = S4 normalised city (with its country), else the phone's calling code | `customer_data.city` present; country from the phone (+91 / 10-digit Indian mobile = IN) |
| Qualified = lead funnel (`funnelCte`): qualified stage move, current qualified stage, visit or win | Same rules written in SQL (stage moves by `toStageId`) |
| Visit = slip of the Ad ROI visit form | Same |

Person = all leads on one phone (last 10 digits of a real phone), else one email. Defaults: buyers 730 days,
qualified and visits 365 days, lost 90 days, chatted 30 days.

## Counts

| | People |
|---|---|
| Leads (not deleted) | 76,859 |
| People (leads merged by phone / email) | 74,295 |
| Leads with no phone and no email (never usable) | 186 |

**Kept out of every list** (not even sent as an exclusion):

| Reason | People |
|---|---|
| Asked not to be contacted (opt-out) | 424 |
| Vendors and suppliers | 397 |
| Blocked contacts | 44 |
| Own team / business numbers | 2 |
| Test leads | 0 |

Junk (not interested / junk-type lost stage, spam or invalid-number flags): 519 people, left out of every seed.

**Seeds** (minimum 100 people to be sent; a lookalike needs 100 people from one country):

| Seed | People | State |
|---|---|---|
| Buyers | 672 | big enough |
| Buyers with value | 2 | **too small yet: 2 of 100** (only 2 purchase rows have an amount; S3 adds amounts) |
| Qualified leads (buyers included) | 1,991 | big enough |
| Visitors | 35 | **too small yet: 35 of 100** |
| Per product family / customer type | not counted | off by default; product family needs sales-ledger rows |

**Exclusion list**: 6,760 people (a person can be in several parts):

| Part | People |
|---|---|
| Existing customers | 672 |
| Lost in the last 90 days | 1,679 |
| Junk / not interested / disqualified | 519 |
| Chatted in the last 30 days | 4,993 |

**Identifiers in the qualified seed** (1,991 people): phone 1,991, country 1,916, email 89, city 197. Name parts are
added for every lead whose name is a real name (not counted here).

**Countries**: qualified seed IN 1,915, other 1, unknown 75; buyers IN 619, other 1, unknown 52. Only India passes
the 100-people-per-country rule, so the lookalikes would be **India only** for now (from the data, not a fixed
setting; a country joins automatically once it has 100+ people and 5 %+ of the seed).

## Lookalikes that could be made today

| Lookalike | Can be made? |
|---|---|
| Value-based, from buyers with value | **No**: the seed has 2 people with an amount. Needs the sale amounts from S1 / S3 on prod |
| Standard, from buyers (672, 619 in India) | Yes, India, 1 % by default |
| Standard, from qualified leads (1,991, 1,915 in India) | Yes, India, 1 % by default |

Meta's own match is unknown until a real upload: Meta only reports an approximate size per audience after it
processes the list (up to 24 hours). The page shows that estimate divided by the people sent.

## Before switching on

1. Audiences are **off** for Stone eXpert (never switched on): nothing is sent until the owner switches it on.
2. Accept Meta's Custom Audience terms for the ad account (Meta refuses customer lists until then).
3. Deploy S1 / S3 so buyers carry amounts; the value-based lookalike follows on its own once 100 buyers have one.
