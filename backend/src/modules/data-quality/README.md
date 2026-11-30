# Data quality (package S4)

Clean, structured data. Every fix is proposed first; nothing here changes a lead's own fields or applies a
structured item without a person.

## Parts

| Part | Where | What |
|---|---|---|
| One phone utility | `shared/utils/phone.util.ts` | `phoneDigits`, `normalizePhoneNumber`, `isPlatformSenderId`, `phoneMatchKey(raw, 'real' \| 'answer')`, `phonesMatch`, `phoneLastN`, `phoneMatchKeySql`, `formatPhoneForDisplay`, `phoneAnswerForStorage`, `phoneVariantDisagreement` |
| Controlled lists + resolver | `value-lists/` | `dq_value_items` per org and list (`kind`): built-ins, items from the org's data (`proposed`), items the model suggests (`proposed`), items a person adds. `dq_lead_values`: one value per lead and list with raw text, standing and method |
| Lead filters | `value-lists/normalized-filter.util.ts` | filter fields `dq_city`, `dq_customer_type`, `dq_lead_source` (source `normalized`) in the lead filter catalog and SQL builder |
| Data health checks | `checks/data-health.service.ts` | counts + rows + fixes (below) |
| Stage-change logging | `stage-log/` | `logStageMoveActivity` for writers that update the row directly; the writer audit is `stage-writers.spec.ts` |
| Structuring proposals | `structuring/` | reads free text, code prefilter, one cheap model call per 20 texts, stores `dq_proposals` (pending). `confirm` → S1 sales / lead note |
| Nightly jobs | `dq-scheduler.service.ts` | structuring job and resolver, both off by default, org-local 02:00, one run per night (Redis key) |
| Settings | `dq-settings.service.ts` | `organizations.settings.dataQuality` |

Migration `0470_data_quality.sql` (4 tables, RLS enabled; forced on `dq_runs` / `dq_proposals`; not forced on
`dq_value_items` / `dq_lead_values` because the lead list filter reads them in plain queries, joined on the
lead's own `organization_id`).

## Phone utility: the four old variants

| Old name | Now | Mode |
|---|---|---|
| `normalizePhoneNumber`, `isPlatformSenderId` (leads/utils/phone.util) | moved unchanged, re-exported | - |
| `phoneLast10` (social-wa-merge-match.util) | `phoneMatchKey(x, 'real')` | lead / chat phones: no PSID, 10+ digits |
| `phoneLast10` (form-lead-link.util) | `phoneMatchKey(x, 'answer')` | typed answers: 8+ digits |
| `last10Sql` (form-lead-link.service) | `phoneMatchKeySql(col)` | same SQL text |
| `normalizeOpsPhone` (ops-phone.util) | `phoneAnswerForStorage` | moved unchanged |

`shared/utils/phone.util.spec.ts` compares every old function (frozen copy) with the new code on real-shaped
samples and 20,000 random strings. About 29 other files still inline the same SQL
`right(regexp_replace(…), 10)`; they match the same way and can switch to `phoneMatchKeySql` when touched.

## Standing and methods

- `said`: the text names the item exactly (label, key or a listed spelling).
- `inferred`: a known name followed by more words, one spelling slip (7+ letters, same first two letters), the
  model, or derived from the lead's customer type (`segment_id`) set by the AI.
- `confirmed`: a person set it (`method = person`), or the customer type was set by staff. Never overwritten.

## Checks and fixes

| Check | Fix |
|---|---|
| `duplicate_phone` (same real phone, different chats; Deal #2 of one chat is not a duplicate) | Merge through S2 (`LEAD_MERGE_SERVICE`); disabled with a reason until S2 registers it |
| `likely_duplicate_name_city` | same |
| `no_phone` | open the lead |
| `city_not_normalised`, `source_not_normalised` | normalise the shown leads (resolver on those ids) |
| `sale_unlinked`, `sale_no_value` (S1 `sales`) | open / link on the sales page |
| `stage_without_activity` | write the missing `stage_change` activity (marked `repair: data_health`) |
| `form_entry_deleted_lead` | relink to the live lead with the same phone |

## Stage writers (audit)

All go through `LeadsService.update` (activity in its transaction + `leadStageChanged` → ledger outcome),
except these direct writers, which write both themselves: follow-up auto-park, auto-lost scanner (social no
phone; now with the from-stage), inbox action card, agent feedback, AI agent opt-out and cancel request
(fixed in S4: they wrote no activity; cancel now picks the Lost stage by kind and writes org-scoped). Imports
and new leads only create leads; there is no bulk stage move.

## REST (`/api/data-quality`, owner / admin)

`GET summary`, `GET checks/:check`, `GET phone-report`, `POST fix/log-activity/:leadId`,
`POST fix/relink-entry/:submissionId`, `POST fix/merge`, `GET lists/:kind`, `POST lists/:kind/items`,
`PATCH lists/:kind/items/:key`, `POST lists/:kind/propose`, `POST lists/:kind/resolve` (`apply`, `useModel`,
`leadIds`), `GET lists/:kind/breakdown`, `GET|POST leads/:leadId/values[/:kind]`, `GET proposals`,
`POST proposals/run`, `POST proposals/:id/confirm|reject`, `GET runs`, `GET|PATCH settings`.

MCP: 21 tools in `modules/mcp/mcp-data-quality.tools.ts`, same rules.

## For other packages

- P14 lost reasons: a list is any `kind`. `ValueListsService.saveItem(v, 'lost_reason', …)` /
  `itemsOf(org, 'lost_reason')`, and the pure `buildIndex` + `resolveDeterministic` work on any items. The lead
  filter shows `dq_<kind>` for `city`, `customer_type`, `lead_source` only; add a kind to `DQ_OWN_KINDS` to
  get its filter.
- S2 merge: provide `LEAD_MERGE_SERVICE` (`LeadMergeProvider` in `contracts.ts`).
