# Stock + costing — plan for the remaining gaps

1 Nov 2026. Builds on Stock S1–S6 (on master, 3f1c449a). Goal: the owner sees and controls
all stock and **all cost at any level they pick** — block, order, lot, customer, step, worker,
month, or any other question their forms ask. Nothing is fixed to one industry or one level.

## Principle: cost level is dynamic

Every cost line (material now, labour / power / machine later) carries a **dimensions**
snapshot: the values of the questions the owner marked as *cost keys* on their forms
(e.g. "Block no", "Order no", "Customer"), plus the form (step), worker, item and date.
Keys are inherited through linked slips (`linked_submission_ids`), so a polishing slip
that points to a block slip also gets that block's order and customer.
The report then lets the owner pick **any** key as the level, drill down level after
level (Order → Block → Step → Item), filter, and save the view. No level is chosen by us.

## Slices (order = value for owner ÷ effort)

| # | Slice | What the owner gets | Data change |
|---|---|---|---|
| C1 | **Low stock on WhatsApp** | Low-stock alert also goes as a WhatsApp from the notifier number (same path as Task Engine alerts, `TaskEngineNotifierService.sendWhatsApp`), to owners/admins; per-org on/off and who gets it in Ops settings. | none (org setting) |
| C2 | **Move kinds + wastage** | Each move has a kind: purchase, use, edit, manual in/out, count, **waste**, transfer. "Stock gaya" asks *used* or *wasted* + reason list (owner-editable). Wastage % per item / step / worker in Overview and Costing. | `ops_stock_moves.kind` + backfill from note prefixes |
| C3 | **Suppliers + purchase history** | In-moves carry vendor (existing `vendors` module) and bill no. Item drawer: rate history chart, last rate per vendor, "rate up 8% vs last bill" flag. Costing: group by vendor. | `vendor_id`, `bill_no` on moves |
| C4 | **Cost keys (dynamic level)** | Owner marks any form question as a cost key (Setup tab, with auto-suggest: questions named block/order/lot/customer or used as the chain item number). Report: pick level, drill down, filters, saved views, CSV. Old moves backfilled from their slip. | `ops_cost_keys` (form, field, label); `dimensions jsonb` on moves + GIN index |
| C5 | **All costs, not only material** | Merge `wip/ops-costing` B1–B2 (cost heads with dated rates, rate × qty and time from forms), finish B3–B5. Cost lines get the same dimensions, so one report shows material + labour + power + machine at any level, with "cost not fully known" gaps. | migration 0202 renumbered after 0233 |
| C6 | **Lots / batches (optional per item)** | Item setting "track lots": each purchase is a lot with its own rate; use picks a lot (FIFO by default, worker can choose). Cost uses the lot rate, not the average. Lot balance list. | `ops_stock_lots`, `lot_id` on moves |
| C7 | **Reorder + purchase orders** | From a low item: suggested qty (from 30-day use and lead time), draft PO, send to vendor on WhatsApp **after owner approves**, receive goods against the PO (fills stock). Open POs list. | `ops_purchase_orders` + lines |
| C8 | **Locations** | Godowns / sites: stock per location, transfer between them, per-location low alert. Existing stock goes to "Main". | `ops_stock_locations`, `ops_stock_balances` |
| C9 | **MCP + checks** | Every slice adds its MCP tools (owner's Claude can ask "cost of order 452 by step", "which vendor raised rates"). One read-only SQL check per slice on the local DB; Ranveer tests on prod. | — |

C1–C3 are small and independent. C4 is the core of "any level" and comes before C5 so
labour cost lands on the same dimensions. C6–C8 only when a customer needs them, but the
data shape (kind, dimensions) is laid down early so they don't need a rewrite.

## Rules (same as before)

- English app text; Hinglish/Hindi only in `frontend/src/i18n/app/*`.
- Additive migrations with `IF NOT EXISTS`; one migration per slice that needs one.
- Stock use on submit and `get_ops_block_cost` keep working unchanged.
- No AI tokens: auto-detect stays rule-based.
- Every commit `[skip apk]` (no mobile change planned); stop before each push and before
  any message sent to a vendor.

## Questions for Ankit sir (none block C1–C4)

1. Lots: average rate or FIFO by default when an item tracks lots?
2. Wastage: count it in the cost of the block/order it happened on, or show it apart?
3. Purchase orders: does anyone besides the owner approve before sending?
4. Locations: needed now (which customers have more than one godown/site)?
5. C5 merge: OK to turn on `opsCosting` for Stone eXpert first and compare with their sheet?

## Open from earlier

- Operations menu: Assign work, At a glance and People are hidden until an org has an
  active chain, checklist or delegation — a new org can't give its first delegation.
  Proposed: always show these three to owners/admins. Waiting for go-ahead.

## Progress (1 Nov 2026, branch `ranveer`, not pushed)

| Slice | Commit | Migration | Notes |
|---|---|---|---|
| C1–C4 | 7b7f914e | 0234 | WhatsApp alert via Task Engine notifier; kinds + wastage; supplier/bill + rate history; cost levels + drill-down |
| C5 | 4b729769 (merge), c9822842 | 0235 (was 0202), 0236 | wip/ops-costing merged; cost lines carry levels; Setup card for cost heads + mappings; `POST costing/enable` |
| C6 + C8 | this commit | 0237 | lots (FIFO, chosen lot first, opening lot when turned on), locations + balances + transfer, link location |
| C7 | this commit | 0238 | reorder suggestions, purchase orders (draft → owner/admin approve → WhatsApp link the owner sends → receive fills stock) |
| C9 | this commit | — | MCP for every slice (12 new stock tools here) |

Not checked yet: an end-to-end run on a local API (swap was over 2 GB, so no server was started),
and nothing clicked through in the browser. Transfers are left out of cost and in/out totals.
A location's own reorder level (`ops_stock_balances.reorder_level`) exists but is not used yet.
