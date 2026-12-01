# 01 — Findings (2026-10-09)

Read-only deep dive of `master` @ `ae44da4fa` plus prod DB (org `e062021f…`, Stone eXpert).
`BE` = `backend/src`.

## 1. Where lead facts are stored

| Store | Written by (live) | Read by |
|---|---|---|
| `lead_states.facts` | AI `update_lead_info` / `save_lead_memory` (`BE/modules/ai/services/orchestration-v2/tool-handlers/update-lead-info.handler.ts:89-98`, `save-lead-memory.handler.ts:61-70`), Meta form sync (`BE/modules/meta-ads/meta-ads-sync.service.ts:293`), import (`BE/modules/leads/utils/import-orchestration-facts.util.ts:52-104`) | AI prompt + stage gate + web AI panel via `buildLeadProfile` (`BE/modules/leads/utils/lead-profile.util.ts:268-313`); lead detail `qualification` (`leads.service.ts:3241-3272`) |
| `lead_states.extracted_data` | Per-turn pre-extractor (`deterministic-extraction.service.ts:56-86`: budget, location, timeline, property_type, contact_name, intent), template/broadcast seed, social phone (`goal-extraction.service.ts:53`), agent edit `PATCH /leads/:id/ai-facts` (`leads.service.ts:5112-5162`), import, memory worker (whole-object write) | Follow-up messages + product picks, inbox list/search, leads list/filters, all lead filters + AI filter + MCP filters, task brief, escalation/task cards (`shared/lead-summary.util.ts`), agent WA notifications, quotes/artifacts, social→WA twin lookups, mobile app |
| `leads.ai_memory` | Memory worker (summary, objections…), follow-ups, merge, mobile create | Summary everywhere; budget/timeline read in many places but **deleted by the worker each run** (`sales-memory-extractor.service.ts:168-174`) |
| `leads.customer_data` | IndiaMART, mobile create/edit (whole-object), MCP `update_lead` | AI profile (lowest priority), mobile profile, `leadType` filter |
| `leads.industry_data` | nobody | nobody — **dead**, 0 rows with data |
| `leads.nurture_summary` | nurture classifier | nurture card — a third "summary" |
| `lead_states.active/completed/failed_goals` | nobody since the Goal Engine was retired | Meta-ads "goals" funnel (now mostly empty) |

Plain lead columns (`name`, `phone`, `email`, `company`, `value`, `segment_id`) and the `customers` table hold
the same concepts again.

Prod rows with data: extracted_data 73,212 · facts 62,772 (61k from today's import) · ai_memory 7,367 ·
customer_data 1,562 · industry_data 0.

## 2. Fifteen places that define key names

1. `lead_stages.exit_criteria` — free-text `{key,label}` (`schema/leads.ts:60-63`, web `PipelineStageDetails.tsx:44-125`, MCP `create/update_lead_stage`).
2. `segment_playbooks.required_fields` — `{key,label,type,enumValues,description}` (`schema/business_rules.ts:243-274`, web `CustomerTypesPanel.tsx`, MCP customer types).
3. Runtime keys the LLM picks (`update_lead_info` passes unknown keys through; `save_lead_memory` takes any key).
4. `PROFILE_FIELDS` — `lead-profile.util.ts:39-179` (canonical `city`, `material`, `requirementSqft`, …).
5. `QUALIFICATION_FIELDS` + Meta form mapper — `lead-qualification.util.ts:8-160` (canonical `quantity_sqft`, `material_type`, …).
6. `FACT_ALIASES` / correctable keys — `human-confirmed-facts.util.ts:8-50` (+ DTO, MCP `update_lead_ai_facts`, web lead page).
7. `CORE_EXTRACTED_FIELDS` + key discovery — `lead-filter/lead-filter-catalog.service.ts:144-480`.
8. `lead_insight_field_clusters` — LLM-made per-org alias clusters (`lead-insight-canonicalizer.service.ts`).
9. Pre-extractor / memory worker / `isMemoryQualified` fixed key lists.
10. Import mappings (web CSV, `import-extracted-facts.util.ts`, `import-orchestration-facts.util.ts`, MCP schema).
11. IndiaMART `customer_data` keys; mobile create-lead keys.
12. Artifact registry `requiredFields` + `generate-artifact.handler.ts:51-73` alias fill.
13. Hard-coded read lists (inbox/lead list projections, task brief, escalation card, continuity `PRODUCT_FACT_KEYS`, follow-up `INTEREST_KEYS`, broadcast seed, web/mobile label maps).
14. Legacy goal/process `extractionSchema` + `SYNC_TO_LEAD_KEY`.
15. Saved filter / campaign / broadcast `filter_spec` field names.

The four alias tables (4–7) disagree: city is `city` vs `location`; quantity `requirementSqft` vs `quantity_sqft`;
`property_type` means material in 4–6 but project type in 7.

## 3. This org's own config disagrees with itself

| Concept | Stage exit criteria | Customer types (required fields) |
|---|---|---|
| City | `location` | `customerCity`, `fitterCity`, `companyCity`, `projectLocation` (+ `country`) |
| Quantity | `quantity_sqft` | `approxQuantity` (ranges), `approx_quantity_sqft`, `approxSqft`, `totalAreaSqft`, `monthlyQuantity`, `availableQuantity` |
| Material | `property_type` | `materialType`, `materialRequired`, `materialOffered` |
| Budget | `budget_or_target_price` | `budgetRange` |
| Timeline | `timeline` | `laying_start_timeline`, `supplyTimeline` |
| Colour | `colour` | `colorPreference` |

`resolveRequiredFields` (`orchestration-v2/resolve-required-fields.util.ts:34-64`) dedupes by exact key, so a
lead can be asked for `location` and `customerCity` as two fields. The gate's alias table has no `colour`,
`fitterCity`, `approxQuantity`, `approxSqft`, `laying_start_timeline`.

## 4. Exit criteria mix facts with system events nobody produces

Stage criteria `first_reply_sent`, `product_shared`, `price_shared`, `customer_interest_confirmed`,
`next_step_confirmed`, `call_datetime_confirmed`, `material_selected`, `quote_sent`, `discount_discussed`,
`call_completed` have **no producer anywhere** in code. Prod: **0 leads** have any of them.
The gate (`BE/modules/leads/gates/propose-stage-change.gate.ts:33-60`) only checks truthy facts, so these
stages block forward moves ("3 moves blocked (7d)" on Contacted). Real events exist only as stage
progression triggers (`first_customer_reply`, `artifact_sent/accepted`, `outcome`).

## 5. The AI is not told what fields mean

`resolvedFieldsToJsonSchema` (`resolved-fields-to-json-schema.util.ts:15-35`) emits only `{type, enum}` —
no label, no description. Keys are saved raw; unknown keys pass `sanitizeExtractionPayload`.
Prod: customer-type fields saved by the AI in the last 15 days: **139** across ~4,000 active leads.
Organic `facts` overall: `customerName` 44, `customerCity` 39.

## 6. Other breakage found on the way

- Memory worker drops per-message jobs: producers enqueue `'extract'` (`conversation.resolver.ts:1553`,
  `lead-context-refresh.listener.ts:33`), worker handles only `'extract-memory'`
  (`memory-extraction.worker.ts:52-59`). Summary only refreshes after a follow-up send.
- Whole-object overwrites (lost updates): `extracted_data` in `saveLeadState` (`runtime-state.service.ts:80`)
  and memory worker; `ai_memory` in `followups.worker.ts:1219-1247`, `followup-lifecycle.service.ts:1101-1116`,
  `nurture-evolution-bridge.service.ts:394`, `leads.service.ts:3381` / MCP `update_lead` ("patch" that replaces).
- Agent edits go to `extracted_data`; the AI path writes `facts` without the human lock check.
- Dead readers: `ai_memory.next_action/planned_message` (always stripped), `customers.listPurchasesForPrompt`
  (no callers), Meta-ads goals funnel.
- Instagram follow-ups have no 24h window check (Messenger has one).
- AI replied in Italian to "marble Italian" (chat `051d32d7`).

## 7. Precedent to copy

Products already have an org dictionary: `settings.productFields`
(`BE/modules/products/product-fields-settings.util.ts:1-80`, MCP `get/update_product_field_settings`).
AI settings live in `organizations.settings.aiSettings` (`ai-core.service.ts:156-170`).
