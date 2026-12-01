# Sales ledger backfill: dry run for Stone eXpert

Date: 2026-11-24. Package S1. **Read-only**: `scripts/sales/backfill-dry-run.sh` (SQL in
`backfill-dry-run.sql`, session `default_transaction_read_only = on`) against prod, main org. Nothing was
written; this file holds counts only (no customer names or phone numbers). The real backfill is not built
here: it is an owner-approved step (S2 proposals), and the sales ledger is off by default.

Proposed sale forms (owner question 11, not yet answered): "New Form For Dispatch to customer",
"WhatsApp Sales · Pending dispatch details", "Order Booking (SRS Orders)". Linking simulated with the S1
rule: the entry's own lead link, else the last 10 digits of the mapped phone question (open deal first,
then the latest one).

## What the existing records would become

| Source | Would be sales | Linked to a lead | With a value | Notes |
|---|---|---|---|---|
| Proformas (accepted or money received) | 0 | 0 | 0 | Org has 10 proformas, all drafts; 11 packing lists (not sales) |
| Trade deals (agreed onwards) | 0 | 0 | 0 | 1 deal in total, still sourcing |
| Purchase rows (`customer_purchases`) as import | 647 | 647 | **2** (₹9.15 lakh together) | One row per won lead, closed 2026-07-08 to 2026-11-24 |
| Dispatch form | 104 | 84 today, **91** after phone match | **0** (form has no rate or amount) | 4 with a phone but no lead, 9 with no usable phone; 38 with sqft; 69 on a lead already Won |
| WhatsApp Sales · Pending dispatch | 64 | 0 today, **57** after phone match | 0 | 1 phone without a lead, 6 without a usable phone; 13 with sqft; 43 on a lead already Won |
| Order Booking (SRS Orders) | 3 | 0 | 0 | No usable phone on any of the 3; PI amount question empty |

Overlap: 663 leads have at least one sale record; **25** of them have both a purchase row and a
dispatch entry, so importing both sources as they are would count those sales twice.

Won leads: 812, of which **177** have no purchase row, no accepted proforma and no sale-form entry.

## What this means

- Linking is the smaller problem: phone matching alone would link 148 of 171 form entries (87%). The
  23 left (7 with a phone but no lead, 18 without a usable phone) are the S2 Unlinked list.
- Value is the big gap: of 818 candidate sales only 2 carry an amount. Nothing about Purchase value can
  reach Meta until S3 (rate and amount on the forms, estimates from lot price × sqft) is in place.
- Purchase rows and dispatch entries describe the same sales for 25 leads; a backfill should take the
  form entry as the sale and keep the purchase row only where no entry exists, as proposals the owner
  approves.
- Turning the module on does not import any of this: writers act on new and changed records only, and
  the reconcile job looks back 3 days and never before the switch-on time.

## How to re-run

```bash
scripts/sales/backfill-dry-run.sh                      # Stone eXpert, the three proposed forms
DISPATCH_FORM=<id> WA_SALES_FORM=<id> ORDERS_FORM=<id> scripts/sales/backfill-dry-run.sh <org-id>
```
