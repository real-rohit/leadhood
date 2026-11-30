# Sales ledger (package S1)

One record per sale, linked to its lead and customer, with value, items, salesperson and status.
Spec: `docs/ai/meta-engine-sales-records-2026-11.md` §2, §3, §5.1. Org module **`salesLedger`**, off by
default (Super Admin → Modules, or the owner in Settings → Sales). While it is off nothing is written,
the API answers 403 (settings excepted) and every old path behaves as before.

## Store (migration 0464)

- `sales`: org, lead (null = **unlinked**, S2 links it), customer, `sale_date`, `value` + `currency`,
  `value_standing` (exact / estimated / missing), `paid_amount`, `items` (productId, name, lotRef, family,
  quantity, unit, rate, amount), `product_family`, salesperson (member id, or the name as written),
  `status` (booked / dispatched / paid / cancelled), `source` (form_entry / proforma / trade_deal /
  manual / import) + `source_id`, customer name / phone / city as written, notes, `win_state`
  (none / proposed / applied / dismissed), metadata, audit columns. **Unique (org, source, source_id)**.
- `sale_form_mappings`: per form, `records_sale` (nothing pre-selected) and the mapping (question keys
  for customerName, phone, product, lotRef, family, quantity, unit, rate, amount, date, salesperson,
  city, notes; `fixedUnit`; `status` for new entries).
- Row-level security (FORCE) on both; every query runs in `withOrg` (`sales-db.util.ts`) and filters by
  org. Old tables stay; nothing is dropped.

## Writers (all idempotent: one row per source record)

| Source | Trigger | Rule |
|---|---|---|
| Form entry | `operations.form.submitted / submission_edited / submission_deleted`, `operations.form.submission_lead_linked` | only forms with `records_sale`; lead = the entry's link, else the mapped phone (open deal first); deleted entry cancels |
| Proforma | Meta signal `proforma_accepted` / `payment_added`, ledger domain `proforma.accepted / paid`, reconcile | accepted or money received = sale; fully paid = `paid`; cancelled / revised cancels |
| Trade deal | reconcile (10 min) | AGREED onwards = booked, DISPATCHED / DELIVERED / CLOSED = dispatched, LOST cancels |
| Mark as customer | `lead.marked_customer` (LeadsService.markAsCustomer, REST + MCP `mark_lead_customer` now takes `saleValue`) | source `manual`, id `lead:<leadId>`; no amount + sales already there = nothing added |
| Manual | REST / MCP | a person adds or edits; edited fields are locked against later re-syncs |

Reconcile (`SalesWritersService.reconcileOrg`, every 10 min, off under `DISABLE_BACKGROUND_WORKERS`):
proformas and trade deals changed in the last 3 days and not before the module was switched on
(`settings.sales.enabledAt`). Old records are **not** imported: that is the owner-approved backfill.

## Effects of a linked sale (`SalesEffectsService`, on `sales.sale_recorded`)

1. Repeat sale (lead already Won and its other sales more than `repeatSaleGapDays` apart, default 30):
   a new deal on the same customer (`previous_lead_id`, `deal_sequence + 1`, first open stage).
2. Lead not Won: `autoMarkWon` on → moved to Won through `LeadsService.update` (activity, customer,
   stage event); off (default) → `win_state = proposed` + a timeline note; a person confirms
   (`POST /sales/:id/confirm-won`) or dismisses. A lead moved to Won any other way closes the proposal.
3. Won: `CustomersService.upsertOnWon` (customer + purchase row), sale gets `customer_id`.
4. `leads.value` and `customer_purchases.value` = sum of the lead's live sales (old readers: lead
   funnel, Meta events, customer page).
5. Experience ledger `outcome` (`sale_recorded` / `sale_updated` / `sale_cancelled`) with value,
   currency, standing, status, source; `sourceRef sales:<id>`.
6. `META_CAPI_SIGNAL_EVENT` reason `sale_recorded` (the Meta module decides what to send; not edited).

## REST (`/api/sales`)

| Method | Path | What |
|---|---|---|
| GET | `/sales?from&to&status&source&link&salespersonId&customerId&leadId&family&leadSource&winState&q&limit&offset` | list + `total`, `totalValue`, `missingValue`, `unlinked` |
| GET | `/sales/totals?groupBy=period\|salesperson\|customer\|family\|leadSource&period=day\|week\|month&…filters` | `groups[{key,label,sales,value,paid,missingValue,estimatedValue}]` |
| GET | `/sales/:id` | `{ sale, lead, sourceRecord }` |
| GET | `/sales/leads/:leadId`, `/sales/customers/:customerId` | history (list shape) |
| POST | `/sales` | add (body: leadId?, saleDate?, value?, valueEstimated?, currency?, items[], salespersonId?, status?, customerName?, customerPhone?, city?, notes?) |
| PATCH | `/sales/:id` | edit (same body, only given fields) |
| POST | `/sales/:id/cancel` `{reason?}`, `/sales/:id/link` `{leadId}`, `/sales/:id/confirm-won`, `/sales/:id/dismiss-won` | |
| GET / PATCH | `/sales/settings` | `{ moduleOn, autoMarkWon, repeatSaleGapDays, defaultCurrency }` (PATCH owner / admin) |
| GET | `/sales/forms` | forms with `recordsSale`, `mapping`, `questions[{key,label,type}]` |
| PUT | `/sales/forms/:formId` | `{ recordsSale?, mapping? }` (owner / admin) |
| POST | `/sales/reconcile` | owner / admin: sync recent proformas and trade deals now |

Visibility = the lead list's rule (`resolveTeamDataScope`): a sale is seen with its lead; a sale with no
lead by owner / admin, or by the team of its salesperson. Agents edit only sales they sell or entered.

MCP: `list_sales`, `get_sales_totals`, `get_sale`, `get_lead_sales`, `get_customer_sales`, `record_sale`,
`update_sale`, `cancel_sale`, `link_sale_to_lead`, `confirm_sale_won`, `dismiss_sale_won`,
`get_sales_settings`, `update_sales_settings`, `list_sale_forms`, `update_sale_form_mapping`
(`mcp/mcp-sales.tools.ts`, same services).

## For later packages

- **S2** (link sales without a phone, merge): `SalesService.list(v, { link: 'unlinked' })`,
  `SalesService.linkToLead(org, saleId, leadId, actorId)` (runs every effect). A lead merge re-points
  `sales.lead_id` and calls `SalesEffectsService.syncLegacy` on both leads.
- **S3** (amount on forms, estimates): `SalesService.upsertFromSource({ …, value, valueEstimated: true })`
  sets `value_standing = estimated`; the form mapping already has `rate` / `amount` keys.
- **S4** (clean data): stage changes from `submitAgentFeedback` now write the activity + stage event.
- **M0** (Purchase with value): read `sales` (`value`, `currency`, `value_standing`, `lead_id`) inside
  `withOrg`, or listen to `sales.sale_recorded` / the `sale_recorded` Meta signal.
- Revenue for reports: `sales-revenue.util.ts` (`salesLedgerOn`, `ledgerWonTotals`, `ledgerMonthlyRevenue`,
  `ledgerValueByUser`).

## Tests

- `contracts.spec.ts` (pure rules: value standing, form mapping, statuses, repeat sale, settings).
- `sales.db.spec.ts` (needs `SALES_TEST_DATABASE_URL` with 0464): idempotency per source, repeat sale
  opens a new deal, value standing, unlinked sale, legacy columns in step, visibility, tenant
  isolation, flag off = nothing written.
