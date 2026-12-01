# Sale values (package S3)

Every sale gets an amount: exact where possible, honestly marked where not. Builds on S1's ledger
(`modules/sales`). Settings in `organizations.settings.salesValue`, **all off by default**: with them off
the ledger behaves exactly as S1 built it. Spec: `docs/ai/meta-engine-sales-records-2026-11.md` §5.1.

## Standings

| Standing | Means | Who sets it |
|---|---|---|
| `exact` | a person's or the source's value | form amount / quantity × rate, proforma, trade deal, a person (web / mobile / MCP), the group answer |
| `estimated` | quantity × price at the sale date; basis in `metadata.valueBasis` (lines + English text) | `SalesValueService.estimate` (setting `estimateMissing`) |
| `missing` | no value; `metadata.valueMissingReason` says why | — |

A person's value always wins: S1's edit lock (`metadata.lockedFields` has `value`) keeps it against
re-syncs, and estimates never touch a locked or exact value.

## Rules

- **Two of three** (`completeItem`): quantity, rate, amount → the third (amount = quantity × rate). Used
  for form entries (S1 `draftFromFormEntry`), group answers and estimates.
- **Estimate** (`estimateSale`, `priceFor`): per item, the newest live proforma (not draft / cancelled /
  revised) of this lead or the same phone that names the same product, lot or name, on or before the sale
  date; else the product's price at the sale date (`product_change_log` basePrice history). Product match:
  id, else one product whose metadata value or name word equals the lot reference, else the exact name;
  live products first, then removed ones (a sold lot keeps its last price). Every item must be priced.
- **Never an estimate** when the quantity is unknown (`no_quantity`), the price is 0 (`price_on_request`),
  no price is found (`no_price`), the units differ (`unit_mismatch`), the quantity has no unit and the
  product is not sold per piece (`unit_unknown`), or items mix currencies (`mixed_currency`).
- **Currency**: stored per sale (form `currency` question or `fixedCurrency`, else the org default).
  Totals are per currency (`byCurrency`); the headline `value` is in the org currency (or the only one);
  `converted` = everything in `reportingCurrency` at the owner's `fxRates` (currencies without a rate are
  listed in `unconverted`, never guessed).

## Group question (`SalesValueAskService`, setting `askInGroup`)

On `sales.sale_recorded` (created) for a form entry filed by the group bot without an exact value: after
20 s (retry at 90 s while the bot's run log is not there yet) one short question in that group, quoting
the post (`gb.saleValue.ask`, group's reply language). Once per sale (`metadata.valueAsk`); never in a
silent / shadow group. Answers: a reply quoting the question (anyone, 7 days), or the poster's own message
that is only an amount (24 h). `parseAmountAnswer` reads "210 rate", "@210", "rate 210/sqft", "3.5 lakh",
"₹3,50,000", "1.2 cr", "35k", "dhai lakh", "saade teen lakh", "साढ़े तीन लाख"; a bare number is a rate or a
total by its size against the known price. Saved exact + locked, with `metadata.valueGivenBy` (member,
name, phone, text). A value a person set in Leadhood is not overwritten from the group.

The bot is reached through `shared/group-bot/group-bot-hooks.ts` (the bot registers a poster and runs the
answer hooks first in `handleMessage`); neither module imports the other.

## Reminder (`SalesValueDigestService`, setting `digest`)

Daily from 9:00 India time, or Mondays: an in-app notification (with push) to each salesperson for their
sales and to the owner and admins for all, of sales estimated or missing in the last 90 days, opening
Sales → To confirm. Once a day per org (Redis lock). Off under `DISABLE_BACKGROUND_WORKERS`.

## Mark as customer

REST `POST /leads/:id/mark-customer` takes `value` or `valueSkipped: true`; MCP `mark_lead_customer` needs
`saleValue` or `valueSkipped` while the ledger is on; the public action card sends `saleValue` /
`valueSkipped` with a Won stage (now a sale). A skip is recorded on the sale (`metadata.valueSkipped`).

## REST (`/api/sales-value`)

| Method | Path | What |
|---|---|---|
| GET / PATCH | `/settings` | `estimateMissing, askInGroup, digest, digestToSalesperson, digestToOwner, reportingCurrency, fxRates` (+ `fxRatesRemove`); PATCH owner / admin; rates merge by currency |
| GET | `/to-confirm?standing&salespersonId&from&to&q&limit&offset` | the list (S1 list shape) |
| POST | `/:saleId/confirm` `{ value?, currency?, via? }` | no value = accept the estimate |
| POST | `/:saleId/estimate` `{ dryRun? }` | re-run the estimate |
| GET / POST | `/forms/:formId/amount-questions` | plan / add the rate and amount questions (owner / admin) |
| GET | `/reminder` | what the reminder holds now (owner / admin) |

S1's `/api/sales` list and totals now return `currency`, `byCurrency`, `converted`, `estimatedValue`, and
take `valueStanding` (exact / estimated / missing / to_confirm).

MCP (`mcp/mcp-sales-value.tools.ts`): `get_sale_value_settings`, `update_sale_value_settings`,
`list_sales_to_confirm`, `confirm_sale_value`, `estimate_sale_value`, `preview_sale_form_amount_questions`,
`add_sale_form_amount_questions`, `get_sales_value_reminder`.

## Tests

- `value.spec.ts`: Indian formats, two-of-three, units, estimate rules and standings, price history,
  per-currency totals and conversion, settings defaults (= S1), reminder timing, ask-once rule.
- `sales-value-ask.spec.ts`: the ask-once flow with stand-ins (quoting, poster-only bare amounts, silent
  group, unclear answer, a person's value kept, org isolation).
- `sales-value.db.spec.ts` (needs `SALES_TEST_DATABASE_URL` with 0464 + 0469): settings off = S1,
  estimate + basis, price at the date, never on price on request / no quantity, tenant isolation, a
  person's value locks, one-tap confirm, group rate, per-currency totals + conversion, skipped amount.

Dry run of a backfill: `scripts/sales/value-dry-run.sh` (read-only, counts only).
