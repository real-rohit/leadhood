# 02 — Plan

## Target

One **Lead Fields** dictionary **per org**, edited in AI Orchestration → new tab "Lead Fields" and over MCP.
Every writer normalizes to its keys; every reader resolves through it.

**Nothing about an org's fields is hard-coded.** Each org owns its keys, labels, descriptions, options and
aliases. Code never depends on a key name: where a feature needs a meaning (quote needs the quantity,
filters/follow-ups need the city, `leads.value` needs the budget), it looks up the field the org gave that
**role**. No field with that role → the feature skips it. Only these are fixed by code:

- the 4 lead-column fields — name, phone, email, company (they are `leads` columns; org can relabel);
- the list of **roles**: city, state, country, material, quantity, budget, timeline, project_type
  (at most one field per role per org);
- the list of **signals** (system events) — orgs choose which ones gate which stage.

New orgs start from an editable starter template; it is a suggestion, not something code relies on.
Key names in this doc such as `quantity_sqft` / `city` are the **proposal for Stone eXpert's dictionary**.

### A field

| Property | Example | Notes |
|---|---|---|
| `key` | `city` | the org's key for this field, never renamed once used |
| `label` | City | shown in UI and sent to the AI |
| `description` | Delivery/site city of the customer | **sent to the AI** in `update_lead_info` |
| `kind` | `fact` / `signal` | fact = customer tells, AI saves · signal = system detects from events |
| `type` | string / number / boolean / enum / date | |
| `options` | enum values | a customer type may override options for its own leads |
| `aliases` | location, customerCity, fitterCity, companyCity, projectLocation | old names, read + normalized on write |
| `role` | `quantity` | optional system meaning, from the fixed role list; one field per role |
| `storage` | `facts`, or a lead column for name / phone / email / company | |

Stored like product fields: `organizations.settings.leadFields` (precedent
`products/product-fields-settings.util.ts`, which already uses `role`). An org with no dictionary gets the
starter template proposed on first open; nothing is merged into a saved dictionary behind the org's back.

### Signals (kind = `signal`)

Computed by the backend from events, never asked of the customer, never saved by the AI:

| Signal | Source event |
|---|---|
| `first_reply_sent` | first outbound AI/agent message on the lead |
| `product_shared` | AI/agent sent product media (search_products result / catalog) |
| `price_shared` | AI sent a price from search_products / pricing |
| `quote_sent` | artifact sent |
| `customer_interest_confirmed` | positive reply after product/price shared (intent) — *to confirm* |
| `next_step_confirmed`, `call_datetime_confirmed`, `call_completed` | visit/call booked or done (tasks / calendar / call log) — *to confirm* |
| `material_selected`, `discount_discussed` | intent / artifact events — *to confirm* |

The gate checks signals from events plus facts from the resolver.

## Phases (each ships to master on its own)

### Phase 1 — Dictionary + settings + MCP
- Backend: `lead-fields` util (types, roles, signals, normalize/validate), stored per org in `organizations.settings.leadFields`; `GET/PUT /ai/lead-fields`.
- MCP: `get_lead_fields`, `update_lead_fields` (+ orchestration guide text).
- Web: AI Orchestration → "Lead Fields" tab (list, add/edit, aliases, kind).
- First-load proposal built from the org's own current keys (stage criteria + customer types + observed facts), grouped by meaning, with roles suggested; org reviews and saves. For Stone eXpert: mapping in `01-findings.md` §3.
- Stage exit-criteria and customer-type editors pick keys from the dictionary (dropdown); server rejects unknown keys (existing configs keep working until edited).

### Phase 2 — Signals
- Signal producers from existing events; gate reads them. Unblocks stages stuck on signal criteria.

### Phase 3 — AI writes through the dictionary
- `update_lead_info` schema carries label + description; save path normalizes keys to canonical; human lock enforced on write; lead-column fields go to columns.
- `resolveRequiredFields` dedupes by canonical key (no "city twice").
- Agent edit (`/ai-facts`) writes `facts` with the human lock.

### Phase 4 — One resolver for every reader
- Replace PROFILE_FIELDS / QUALIFICATION_FIELDS / FACT_ALIASES / CORE_EXTRACTED_FIELDS with the org dictionary; hard-coded key lists become role lookups.
- Move follow-ups, filters (+ AI filter, saved filters, campaigns, broadcasts), inbox/leads lists, task brief, escalation/task cards, agent notifications, quotes, continuity block, mobile (via API) onto the resolver.
- Merges instead of whole-object writes for `extracted_data` / `ai_memory`.
- **Mobile (one build, here only):** today it reads `extracted_data` / `ai_memory` / `customer_data` by fixed
  key (`models.dart` `_pickLeadIntelField`, `contact_profile_sheet.dart`, `followups_screen.dart`,
  `inbox_filter_sheet.dart` hard-codes `source: 'extracted_data'`) and writes `customer_data` / `ai_memory` on
  create/edit (`create_lead_dialog.dart`, `chat_screen.dart`, `edit_contact_sheet.dart`). After: the API sends a
  resolved `[{key,label,value,role}]` list and the dictionary; the app renders it generically (profile, inbox
  chips by role, create/edit forms, filters). Later dictionary edits need **no app update**.
- Old app builds keep working: the backend keeps filling the old stores until every agent phone runs the
  new build (agent health shows each phone's build). Phase 5 waits for that.

### Phase 5 — Data cleanup (prod migration, owner approval)
- Backfill `extracted_data` + `customer_data` + legacy `ai_memory` keys into canonical `facts`; dry run + backup first.
- Drop `industry_data`; strip dead `ai_memory` keys; decide one summary (`ai_memory.summary` vs `nurture_summary`).
- Memory worker job-name fix (adds one LLM call per active chat after each burst — owner decision on cost/model).

## Open decisions (owner)

Decisions 1–3 and 5–6 are about **Stone eXpert's own dictionary**, not code.

1. **City:** `customerCity`, `fitterCity`, `companyCity`, `projectLocation`, stage `location` → one `city`? (suggested: yes)
2. **Quantity:** `quantity_sqft` / `approxSqft` / `approxQuantity` (ranges) / `approx_quantity_sqft` / `totalAreaSqft` → one `quantity_sqft` that accepts a range; `monthlyQuantity`, `availableQuantity` stay separate? (suggested: yes)
3. **Material:** `property_type`, `materialType`, `materialRequired` → one `material`; `property_type` no longer means project type; `materialOffered` (supplier) separate? (suggested: yes)
4. **Signals list** in the table above — confirm or edit the *to confirm* ones.
5. **City vs state:** separate fields (suggested: separate).
6. **Org custom fields** (e.g. `hasKishangarhSupplier`, `visitPreference`, `teamSize`) become dictionary entries with their current keys (suggested: yes).
