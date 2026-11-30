# Sale linking backfill: dry run, Stone eXpert (package S2)

Date: 2026-11-24. Read-only run of the S2 matcher (`backend/src/scripts/sale-link-backfill.ts`, connection
opened with `default_transaction_read_only=on`) against prod, org `e062021f-…cba`, over the three forms the
owner named as sale forms. Nothing was written. Counts only: no names or phones. No AI call (the backfill is
deterministic), so no cost.

Prod has no sales ledger tables yet (S1, migration 0464, is not deployed), so there are no ledger sales;
every live entry of the three forms counts as an old entry without a sale.

## Result

| | Entries | High (would link) | Medium (likely) | Low (possible) | None |
|---|---:|---:|---:|---:|---:|
| New Form For Dispatch to customer | 104 | 91 | 5 | 3 | 5 |
| WhatsApp Sales · Pending dispatch details | 64 | 57 | 4 | 0 | 3 |
| Order Booking (SRS Orders) | 3 | 0 | 1 | 1 | 1 |
| **Total** | **171** | **148** | **10** | **4** | **9** |

How the best candidate was found: 148 by phone (84 of them were already linked to a lead on the form itself,
64 found by the entry's phone), 14 by name (no phone, or a phone no lead has), 9 with nothing to match on.

- Bands use the default settings: link by itself at 0.85, likely from 0.50, possible from 0.25.
- No name-only match reached "high": the old entries' salesperson is a free-text pick ("Kisne SOLD Karwaya")
  and most leads have no city, so name matches stay "likely" and need a person. That is the intended
  behaviour for a backfill (and why it writes proposals, not links).
- **29** of the phone matches are phones shared by two or more leads. They link to the open deal first (same
  rule as the form link today), and each proposal says the phone is shared; merging those duplicates first
  (lead merge, S2) keeps the history on one lead.

## What approving would do

When the owner switches the sales ledger on, marks the three forms as sale forms (Settings → Sales or the
form builder) and runs the backfill with `--write` (or Sales → Unlinked → Old records → "Find proposals"):

1. 171 proposals are written (origin backfill). Nothing changes on any lead yet.
2. "Approve all high" (148) imports each entry as its sale (S1 writer) and links it: the lead becomes Won
   (owner decision 12: automatic, owner informed), a customer and purchase row are made, a Won customer with
   an earlier sale more than 30 days apart gets a new deal (repeat sale). Meta signals follow S1's rules.
3. The 10 + 4 likely / possible ones are checked one by one on the page (one tap to link, "create customer",
   or "not a customer sale"); the 9 with nothing stay unlinked until a person adds the customer.

Not checked here: how many of the 148 high ones would open a repeat deal (depends on the order the old
entries are approved in), and the value of each sale (the dispatch form has no amount; S3).

## How to run again

```bash
cd backend
DATABASE_URL=… npx tsx src/scripts/sale-link-backfill.ts --org <orgId> --forms <formId>,<formId> --json
```

Without `--forms` it reads the org's forms marked "records a sale". `--write` writes proposals (the ledger
must be on and migrated).
