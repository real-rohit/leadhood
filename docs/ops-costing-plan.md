# Operations costing — plan and progress

Generic costing on top of the material (stock) cost, for any industry. Approved
design: rev 2 (19 Oct 2026). Order: Phase 0 audit → B1 → B2 → B3+B4 → B5, with a
stop for approval after each.

## Rules
- Every head, unit, rate, item, alias and category is per organisation. No
  industry words in logic, schema, defaults or UI copy.
- Additive only: forms, chains, stock links, stock use on submit and
  `get_ops_block_cost` behave exactly as before.
- Flag `OPS_COSTING` (env kill-switch, unset = allowed) + `enabledModules.opsCosting`
  (must be `true`; off by default). Turning it on also stamps
  `settings.opsCosting.startedOn` once (for B5 "cost not fully known").
- Costing failure never blocks a submit (post-commit listener, try/catch).
- Local DB only (`whatsapp_crm_postgres`, :5433) until the owner takes a prod backup.
- No money in Task Engine scoring.

## Data — migration `0235_ops_costing` (renumbered from 0177 → 0202 → 0235 on 1 Nov 2026 when merged after stock 0233/0234)
Tables in FK order: `ops_cost_heads`, `ops_cost_rates`, `ops_cost_mappings`,
`ops_cost_lines`, `ops_cost_slip_items`, `ops_cost_bookings`. Down:
`0235_ops_costing_down.sql` (by hand; removes the `__drizzle_migrations` row by
the file's sha256).

FKs: `organization_id`, `form_id`, `submission_id` → ON DELETE CASCADE (slips can be
hard-deleted by `discardLookupQuickAdds` and the manual 0164 undo; test scripts
delete orgs); `item_submission_id`, `ops_cost_lines.head_id` / `mapping_id` → SET NULL.
`scripts/ops/sync_db.sh forms` TRUNCATEs forms + submissions without the stock or
costing tables in its list — a pre-existing issue for local copies, not changed.

## B1 — cost heads and rates (built, local)
- `OpsCostingService` (`modules/operations/costing/`): list / create / update / soft
  delete heads; dated rates (latest `effective_from` on or before the day).
  A rate used by booked lines is frozen: it can't be replaced or removed — add a
  new date. A head's unit can't change once a mapping or line uses it.
- REST `operations/costing/*` (status, heads, rates). MCP:
  `get_ops_costing_status`, `list_ops_cost_heads`, `save_ops_cost_head`,
  `delete_ops_cost_rate`, `delete_ops_cost_head`; `update_ops_feature_flags`
  accepts `opsCosting`.

## B2 — rate × quantity from forms (built, local)
- Per-form `settings.costItemRef` (`field` | `lookup`); a register without one falls back
  to the chain's item number field (`process_templates.subject_key_field`, read only).
  Lookups are followed up to 5 hops; a lookup in a repeat group splits one quantity
  equally over its slots (recommendation — needs Ankit sir's confirmation), rounding
  remainder on the last share; empty / deleted / unresolved slots → one general line.
- Mappings: `field` (number / integer / formula; unit must convert to the head's) or
  `duration` (start → stop, head unit hour / minute / day, optional
  `max_duration_hours`), optional condition `{conditionFieldKey, conditionEquals}`.
- Datetimes: with Z / offset (web) as is; without (app `toIso8601String`, picker
  "YYYY-MM-DD HH:mm") as the org's wall time.
- Booking: `OpsCostingBookingService` listens to submission created / edited events
  (post-commit, try/catch). One transaction per slip under an advisory lock:
  supersede active lines, insert new ones at the rate valid on the slip's own day,
  rewrite `ops_cost_slip_items`, upsert `ops_cost_bookings` (gaps: missing_time,
  stop_before_start, duration_too_long, no_rate, item_unresolved, question_missing).
  A failure sets status failed + `cost_booking_failed` form event; the submit is untouched.
- Delete / restore write nothing; reports leave deleted slips out. **Material (stock)
  and cost lines now behave differently on edit / delete** — stock never changes.
- Re-book (dry run by default): reprice NULL-rate lines, retry failed slips,
  backfill item rows (never books cost for old slips). Never touches stock.
- REST `operations/costing/forms/:id/item-reference`, `mappings`, `slips/:id`,
  `rebook`. MCP `set_ops_form_item_reference`, `list_ops_cost_mappings`,
  `map_ops_cost_field`, `unmap_ops_cost_field`, `get_ops_slip_costs`, `rebook_ops_costs`.

### scripts/ops/sync_db.sh (`forms` mode)
Its TRUNCATE already failed before costing: `ops_stock_links`, `ops_stock_moves`,
`process_templates` and `process_instances` reference forms / slips. The whole copy
runs in one transaction, so it rolls back and wipes nothing. Costing tables were
added to the list; a guard refuses any LOCAL_DB_URL other than localhost:5433. The
script only reads prod (pg_dump over the tunnel on 5434). Fixing the rest of the
TRUNCATE would wipe local stock and Task Engine chains — not done (owner's call).

### Later (design only, not built): correcting a wrongly priced line
Owner / admin only, `confirm=true`, reason required. The old line becomes
`superseded` (kept), a new `source='correction'` line is booked with the corrected
rate or quantity and a `corrects_line_id` link, and an audit event
(`cost_line_corrected`: who, why, before / after) is logged. Rates used by lines stay
frozen — the correction changes the line, never the rate table. A later edit of
the slip re-derives from the mapping and supersedes the correction too, so the UI
must warn first (recommendation — needs Ankit sir's confirmation).

## Progress
- [x] Phase 0 audit
- [x] B1 — local: migration up / down / up, 6 unit + 36 smoke checks
- [x] B2 — local: 56 in-process + 28 HTTP / MCP checks, unit specs
- [ ] B3 + B4
- [ ] B5
