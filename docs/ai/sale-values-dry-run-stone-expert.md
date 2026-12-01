# Sale values backfill: dry run for Stone eXpert

Date: 2026-11-24. Package S3. **Read-only**: `scripts/sales/value-dry-run.sh` pulls the entries of the three
proposed sale forms, the purchase rows, the products (live and removed) and their price history with
`default_transaction_read_only = on`, works out values offline with the app's own rules
(`modules/sales/value/value-estimate.util.ts`) and prints counts. The pull is deleted when the script ends.
Nothing was written on prod; this file holds totals and counts only (no names, no phone numbers).
Mappings used: `scripts/sales/value-dry-run-mappings.stone-expert.json` (= the proposal in
`sale-forms-amount-proposal-stone-expert.md`, before any rate / amount question exists).

## Result

| Source | Sales | Exact value | Would get an estimate | Estimated total | Stays missing |
|---|---|---|---|---|---|
| New Form For Dispatch to customer | 104 | 0 | **12** | ₹25.41 lakh | 92 |
| WhatsApp Sales · Pending dispatch details | 64 | 0 | **4** | ₹10.13 lakh | 60 |
| Order Booking (SRS Orders) | 3 | 0 | 0 | — | 3 |
| Purchase rows (`customer_purchases`), not already a form entry | 622 | 2 (₹9.15 lakh) | 0 | — | 620 |
| Purchase rows of leads that also have a form entry (the entry is the sale) | 25 | — | — | — | — |
| **All** | **793** | **2** | **16** | **₹35.54 lakh** | **775** |

## Why the rest stays missing

| Reason | Dispatch | WhatsApp Sales | Order Booking | Purchase rows | All |
|---|---|---|---|---|---|
| No quantity (sqft empty) | 65 | 51 | 1 | — | 117 |
| No price: the lot is not in the catalogue (market lots, lots never listed) | 26 | 9 | 2 | — | 37 |
| No product or quantity at all | 1 | — | — | 618 | 619 |
| Quantity without a unit (purchase rows list products with "quantity 1" and no unit) | — | — | — | 2 | 2 |
| Price on request (price 0) | 0 | 0 | 0 | 0 | 0 |

## What this means

- Estimates help a little with the old records (16 of 793) and much more with new ones: every new
  dispatch entry with sqft and a catalogue lot gets an estimate at once, and the rate / amount questions
  plus the group question give the exact value.
- Of the 12 dispatch estimates, 8 come from lots already sold and taken out of the catalogue: a removed
  product keeps its last price, which the estimate uses (live products are always looked at first).
- The quantity is the biggest gap in the old entries (117 without sqft), not the price.
- The 618 purchase rows with nothing in them (one row per won lead, written when the lead was marked
  Won) cannot be valued by any rule; they stay `missing` and appear in Sales → To confirm only if they
  are imported, which is the owner-approved backfill (S2), not this package.
- No estimate is ever made from a price of 0, an unknown quantity or a quantity without its unit; these
  stay `missing` with the reason shown.

## How to re-run

```bash
scripts/sales/value-dry-run.sh
scripts/sales/value-dry-run.sh <org-id> <mappings.json>
```
