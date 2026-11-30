# Link every sale (package S2)

Every sale reaches its lead and customer. Spec: `docs/ai/meta-engine-sales-records-2026-11.md` §5.1,
S2 row of the implementation plan. Runs only while the sales ledger module (`salesLedger`, S1) is on;
with it off nothing here runs and the group bot behaves as before.

## Store (migration 0468, RLS FORCE, every query in `withOrg`)

- `sale_link_proposals`: one row per subject (`sale` = a `sales` row, `form_entry` = an old entry of a
  sale form from the backfill): `status` open / linked / dismissed / not_sale, `origin` live / backfill /
  group, `method` phone / name / none, `band` high / medium / low / none, `confidence`, `candidates`
  (lead, name, phone, city, stage, confidence, reasons `{code, params, text, weight}`), `tie_break`,
  `group_ask` (the bot asked once), decision columns.
- `lead_merges`: survivor, merged lead, every moved row's primary key per `table.column`, a snapshot of
  both leads, who merged, undo time.

## Matcher (`sale-matcher.service.ts`, rules in `linking.contracts.ts`)

1. **Phone first** (last 10 digits on the lead or its chat). Open deal first, then the latest (same rule
   as the form link). 0.97; other leads with the phone are noted ("may be the same person").
2. **No phone hit:** leads whose name or company is like the written name (pg_trgm + word match;
   honorifics, trade words and the city dropped). Score = name similarity × 0.6, + city 0.15 (− 0.15 when
   the city differs), + salesperson's own lead 0.12, + the lot / product written in the lead's chat in
   the 120 days before 0.12, + a chat within 30 days 0.06, + the salesperson's work on the lead (call,
   note, form, stage) within 30 days 0.06, + already Won 0.03. No name = never more than 0.2; a different
   phone on the lead caps it at 0.8.
3. **Decide:** link by itself at `autoLinkAt` (0.85) when clear of the runner-up by `autoLinkMargin`
   (0.10) or found by phone; likely from `suggestAt` (0.50); possible from 0.25. Two close candidates
   ⇒ one cheap model call (`sale_link_tiebreak`, `AiCoreService.generateStructured`, effort low) when
   `aiTieBreak` is on; it can reorder, and links only if the result is still high. Never in backfill.

Links go through `SalesService.linkToLead` (S1 runs Won / proposal, repeat deal, customer, legacy
values, ledger, Meta). The proposal is claimed first, so the event listener and the group bot never link
twice. A form-entry sale also gives its entry the lead (when it had none) and a `sale_linked` timeline
activity with the reasons.

## Where it runs

- **Every new unlinked sale** (`sales.sale_recorded`, created / updated, no lead) → `processSale(live)`.
- **Group bot** (`block-bot/group-action.service.ts`, sale forms only, through ModuleRef):
  `fillLookups` fills an empty assignee question / the mapped salesperson select with the sender and a
  customer lookup (lead) with a certain match; after save `afterEntrySaved` makes the sale (S1 writer),
  matches it, adds "Sale linked to customer X." to the saved reply, or asks **once** in the group
  ("which customer? reply with the number, or send the phone; new for a new customer"). The answer (quote
  or the sender's next message, within 2 h, Redis) links: phone → that lead or a new customer, number →
  that choice, "new" → new customer. Anything else is read as usual.
- **People:** Sales → Unlinked (web `/dashboard/sales/unlinked`, app Sales → Unlinked).
- **Backfill** (proposals only, no AI): `SaleLinkBackfillService.run` / `src/scripts/sale-link-backfill.ts`
  / REST / MCP. Old entries of sale forms with no sale + unlinked sales. Approve (owner / admin) imports an
  old entry as its sale (S1 writer) and links it. Dry run for Stone eXpert:
  `docs/ai/sales-linking-dry-run-stone-expert.md`.

## Lead merge (`lead-merge.service.ts`)

Never automatic. Owner / admin / manager who can see both leads. One transaction: every uuid column named
`lead_id` / `*_lead_id` (read from the catalog, so new tables are covered), `leads.previous_lead_id` and
memory rows scoped to the lead (`scope_kind = 'lead'`) move to the survivor; a one-per-lead row that would
clash stays and is counted under `kept`; `lead_field_values` is not moved (rebuilt from the lead). The
merged lead is closed first (one open lead per chat), then soft-deleted; the survivor takes its empty
phone / email / company / chat / customer / owner, merged city etc. and tags. Then S1 `syncLegacy` for both.
Undo puts every moved row back by primary key, restores both leads and marks the record undone.
**For S4:** call `LeadMergeService.preview / merge / undo(viewer, …)` (ModuleRef, strict: false) or MCP
`preview_lead_merge` / `merge_leads` / `undo_lead_merge`.

## REST `/api/sales-linking`

| Method | Path | Who |
|---|---|---|
| GET / PATCH | `/settings` (`autoLinkAt`, `suggestAt`, `autoLinkMargin`, `aiTieBreak`, `askInGroup`, `senderIsSalesperson`) | all / owner, admin |
| GET | `/count` (badge), `/unlinked?q&band&limit&offset` | lead-list visibility; candidates limited to leads the member may see |
| POST | `/sales/:id/match {useAi?}`, `/sales/:id/link {leadId}`, `/sales/:id/create-lead {name?,phone?,city?}`, `/sales/:id/not-sale {reason?}` | members who see the sale (and the lead) |
| GET / POST | `/proposals?origin&band&status`, `/proposals/approve {ids?|band, origin?, leadOverrides?}`, `/proposals/:id/reject`, `/backfill {dryRun?, formIds?}` | owner, admin |
| POST / GET | `/merge/preview`, `/merge`, `/merges?leadId`, `/merges/:id/undo` | owner, admin, manager |

MCP (`mcp/mcp-sale-linking.tools.ts`): `list_unlinked_sales`, `get_sale_link_candidates`,
`link_unlinked_sale`, `create_customer_for_sale`, `mark_sale_not_customer_sale`, `list_sale_link_proposals`,
`run_sale_link_backfill`, `approve_sale_link_proposals`, `reject_sale_link_proposal`, `preview_lead_merge`,
`merge_leads`, `undo_lead_merge`, `list_lead_merges`, `get_sale_linking_settings`,
`update_sale_linking_settings`. AI employees may not merge or undo (tier 8).

## Tests

- `linking.contracts.spec.ts` (9 pure): names, phone, bands, city / phone penalties, context reasons,
  tie-break, settings, group answers.
- `sale-linking.db.spec.ts` (11, needs `SALES_TEST_DATABASE_URL` with 0464 + 0468): flag off, phone
  link → Won, name + city + salesperson link and close names stay a proposal, list / link / create /
  not-sale, visibility, tenant isolation, group bot fill + ask once + answers, repeat sale from a group
  entry, merge + undo, backfill dry run / write / approve, settings.
