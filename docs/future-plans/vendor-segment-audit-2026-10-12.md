# Vendor / Supplier segment — prod audit, plan and implementation (Stone Expert, 2026-10-12)

Org: Stone eXpert (`e062021f-560c-4bf0-84c8-b45d1fb07cba`). Sources: prod DB (read-only via the
`scripts/ops/sync_db.sh` tunnel), VentaIQ MCP (`list_customer_types`, rules, stages, follow-ups), and
the orchestration code.

## 1. Does the org have a vendor segment? Yes — but it was a prompt, not a mode

| Item | Value |
|---|---|
| Segment | `suplier` (typo'd slug, label "Vendor / Supplier"), active, created 2026-09-07, relabelled + draft script by `scripts/seed-segment-cleanup.ts` on 2026-09-28 |
| Leads tagged | 340 (1 Jun, 50 Jul, 48 Aug, 124 Sep, 116 Oct) |
| Script | 794 chars: don't pitch, collect firm / city / material / grade / sizes / qty / rate / photos, say purchase team will review |
| Fields | companyName, companyCity, materialOffered, qualityGrade, sizesAvailable, availableQuantity, offeredRate, photosShared |

The script was the **only** thing in the engine that knew a vendor is not a buyer. Stages, stage
instructions, template offers, follow-ups, session keeper, broadcasts, escalation rules, lost rules,
buying signals, Validate and human handoff all treated the lead as a buyer.

## 2. What prod showed

| Signal | Number |
|---|---|
| Vendor leads with any of the 5 vendor-only facts captured | 8 of 340 (none with a rate) |
| Vendor leads whose "material" fact is *their* product stored in the buyer `material` role | 295 |
| Scheduled AI follow-ups sent to vendor chats | 719 messages to 241 vendors |
| Broadcast templates sent to vendor chats | 341 sends to 330 vendors |
| Outbound messages to vendor chats (60 d) mentioning our lots / visit / video call / sqft | ~619 of ~1,940 |
| Human tasks created from vendor leads | 456 (110 still open) |
| Vendor leads in buyer stages | New 91, Contacted 70, Interested 21, Requirement Collected 12 (handoff stage), Qualified 10, Photos&Price 4, Visit Planned 3 |
| Vendor leads in Won – Client | 62, of which 59 are imported real customers re-labelled as vendors |
| Leads with pre-extractor intent `VENDOR_SALES_PITCH` but **not** in the vendor type | 180 |
| Vendor leads whose first inbound was an auto-reply / KYC / OTP text | 27 |

Four prod chats, one per failure mode: ANAY Premium Stone (`d11064cd-…`, Validate blocked a correct
vendor reply with the buyer rule "Location Maps Gated" and escalated the supplier to a sales agent);
stonemadeindia (`d1a86a82-…`, goal engine hallucinated buyer facts, follow-ups pushed Italian marble,
Session Keeper offered "our marble varieties" after a correct vendor turn); Shree Balaji Marble
(`9890cda9-…`, Qualified stage + Alaska template offer turned the reply into a sales pitch); charu
(`9f300cdc-…`, an Airtel KYC SMS classified as vendor).

## 3. Flaws, ranked

1. The customer type had no behavioural authority — one prompt block among 13 always-on rules, stage
   instructions, active offer and a "push factory visit" persona.
2. Validate was buyer-only (never saw the type script).
3. Follow-up engine hard-coded as sales ("You are a sales assistant polishing a scheduled follow-up");
   Session Keeper, time and stage rules all fired on vendors.
4. Broadcasts and campaigns could not exclude a customer type.
5. `materialOffered` is an alias of the buyer `material` role → vendor supply fed product search, campaign
   matching and the Requirement Collected handoff.
6. Classifier confused direction (180 vendor-pitch leads typed as buyers, 59 customers typed as vendors);
   it saw the agent's own messages labelled "USER" and re-classified only on a regex of role words.
7. One segment held stone suppliers, service spam and bot auto-replies.
8. Stage progression, lost rules, buying signals and escalation rules were segment-blind.
9. Housekeeping: slug `suplier`; "Field Sales" import tag kept as an active classifier option.
10. Nothing read the vendor data: no table, page or MCP tool.

## 4. Implemented on this branch (`worktree-vendor-segment`)

### Customer-type MODE (Phase 1)
- `segment_playbooks.mode` = `sell` (default, unchanged) | `collect` | `ignore` — migration
  `0151_vendor_profiles_and_customer_type_mode.sql`; pure helpers in
  `backend/src/modules/ai/services/orchestration-v2/customer-type-mode.util.ts`; DB lookups in
  `segment-playbooks/customer-type-mode.query.ts`.
- Live reply (`ai-agent.service.ts`): mode is resolved once per turn.
  - `ignore` → AI pauses the chat (`paused_by_system`, no task) without replying.
  - `collect` → procurement persona; `[CUSTOMER TYPE MODE: COLLECT]` block placed before
    `[INSTRUCTIONS]`; stage block, active offer, pricing, category price ranges, preferred products,
    objection playbooks, per-turn sales rules and the `[ESCALATION]` rule list are dropped; only
    `update_lead_info`, `save_lead_memory`, `escalate_to_human`, `schedule_task` and the new
    `record_vendor_offering` tool are offered; buying signals are not recorded; Validate judges the
    draft against core rules + the type script (`authorizedFacts` = the script).
- Stage progression (`stage-progression.service.ts`) skips non-sell leads.
- Follow-ups: `scheduleFollowupWithQueue` refuses non-human follow-ups for non-sell leads; the worker
  cancels already-queued ones (`outcome = customer_type_mode`); Session Keeper kickoff returns
  `customer_type_mode`.
- Broadcasts and campaigns: `LeadQueryDto.excludeSegmentId` (csv) + `leads.service` filter; every
  `campaignToLeadQueryDto` call site adds the non-sell segment ids
  (`withNonSellSegmentsExcluded`).
- Classifier: transcript lines are labelled `AGENT (our side)` / `CUSTOMER`; the re-classify hint regex
  now includes seller phrases ("we supply", "rate list", "quarry", "buyer chahiye" …).
- Customer Types UI (`CustomerTypesPanel.tsx`) and MCP (`create_/update_customer_type mode`,
  `list_customer_types` returns `mode`, guide updated).

### Vendor data + matching (Phase 2) — same engine as product discovery, no industry word lists
- Tables `vendor_profiles` (one per lead) and `vendor_offerings` (unique per vendor + normalized key),
  schema `core/database/schema/vendors.ts`. An offering carries `search_vector` (generated), a trigram
  index on `raw_name`, a text `embedding` in the catalog's embedding space, and a catalog link
  (`catalog_product_id`, `variety_key`, `category_id/label`, `catalog_match_score`).
- Catalog link: when an offering is recorded, `ProductEmbeddingService.hybridSearchByText` (full-text +
  pg_trgm fuzzy name + text/image vectors, RRF) is run on its name; the top hit is accepted only when it
  is lexically grounded (score ≥ 1.5/61, i.e. a keyword/fuzzy hit, not vector-only). The offering is
  then embedded with the same multimodal text model as products.
- "Who can supply X?" (`findSuppliersForProduct`): the same hybrid retrieval over `vendor_offerings` —
  keyword (tsvector any-word + word_similarity on raw_name), semantic (cosine vs the ask's vector,
  cut-off `MAX_PRODUCT_TEXT_VECTOR_DISTANCE`), and a same-variety bonus when the ask itself resolves
  to a catalog variety the offering is linked to; fused with RRF (k=60, keyword ×2). Rejected
  offerings never match; confirmed outrank drafts at equal score. Each row returns `score` + `matchedBy`.
- Missing-demand report naming: the hardcoded stone word list is gone. `missing-demand.util.ts`
  takes a `DemandVocabulary` built from the org's product categories + aliases
  (`demand-vocabulary.query.ts`, cached 60 s); only language fillers and colours are built in.
- Guard: a buyer-side reply (sell mode) that contains any vendor's phone number is blocked before
  Validate's LLM check (`VendorsService.findVendorPhoneLeak`, cached phone keys) — vendor identity
  never reaches a customer; the team sources and quotes under the business's name.
- `modules/vendors/`: `VendorsService` (record from AI, enrich/link/embed, list / get / by-lead, update,
  add / update / delete offering, `findSuppliersForProduct`, `matchDemand`, `reindexOfferings`),
  controller `/vendors` (+ `POST /vendors/reindex`), pure helpers `vendor-offering-name.util.ts` (+ spec).
- Tool handler `orchestration-v2/tool-handlers/record-vendor-offering.handler.ts` (+ spec): one item per
  product, comma lists split, rate parsed with unit, inbound photos attached.
- Backfill: `backend/src/scripts/backfill-vendor-offerings.ts` (dry-run default, `--execute`,
  `--org <id>`) turns the material strings already stored on vendor leads into `ai_draft` offerings;
  then `POST /vendors/reindex` (or MCP `reindex_vendor_offerings`) links and embeds them.

### Mobile app (Flutter)
- `/vendors` list (search, "who can supply…" product filter, needs-review / confirmed chips) and
  `/vendors/:id` detail (call, chat, verify, confirm / reject / remove offerings, add offering) under
  `mobile/lib/features/vendors/`; drawer entry gated by the `vendors` nav section; `User.canOpenAppPath`
  updated; API methods in `api_service.dart`.
- Lead profile shows a "Vendor — what they sell" card when the lead has a vendor record
  (`widgets/vendor_supply_card.dart`). Flutter is not installed on the dev Mac: run `flutter analyze`
  before building.

### Vendors page + matching (Phase 3)
- `/dashboard/vendors`: search / material / city / kind / status filters, expandable vendor rows with
  offerings, confirm / reject / delete, add offering, verify vendor, notes, call + chat links.
- Enquiries board: a "N vendors can supply" badge under each asked-for product, linking to Vendors
  filtered by that material.
- Nav: `vendors` section (frontend + backend `nav-sections.ts`), MANAGE_LEADS permission (same as Customers).

### MCP (Phase 4)
`list_vendors`, `get_vendor`, `get_vendor_for_lead`, `find_suppliers_for_product`, `match_vendor_supply`,
`update_vendor`, `add_vendor_offering`, `update_vendor_offering`, `delete_vendor_offering`,
`reindex_vendor_offerings` (`mcp-coverage.tools.ts` / `mcp-coverage.executor.ts`);
`scripts/mcp-coverage-audit.py` → vendors fully covered.

## 5. Rollout for Stone Expert (config, after deploy)

1. `update_customer_type` on `suplier`: `mode = "collect"`; add `classificationCriteria.keySignals`.
2. Replace the vendor fields `materialOffered` / `companyCity` / `qualityGrade` with non-aliased Lead
   Fields (`vendorMaterialOffered`, `vendorCity`, `vendorQualityGrade`) or drop `materialOffered`
   entirely — the tool now records supply; `update_lead_info` only needs company and city.
3. Narrow the "Vendor / Sales-Bot Filter — Stop After One Reply" rule to marketing / software spam, or
   create a separate "Service vendor / bot" type with `mode = "ignore"`.
4. Deactivate "Field Sales" as a classifier option (keep the lead tag).
5. Run `npx tsx src/scripts/backfill-vendor-offerings.ts --org e062021f-560c-4bf0-84c8-b45d1fb07cba`
   (dry-run, then `--execute`) and review drafts on the Vendors page.
6. Re-classify the 59 Won customers and the 180 vendor-pitch leads currently typed as buyers (force
   classify from the lead page or `search_leads` + `update_lead` segment).

## 6. Measure after rollout

Zero follow-ups / broadcasts to collect-mode leads; zero escalation tasks from vendor chats except
human-request; ≥ 1 offering recorded per stone-vendor conversation; vendor leads no longer in buyer
stage columns; `VENDOR_SALES_PITCH` leads outside the vendor type → near 0.

## 7. Review of the backfilled vendors — 2026-10-13

All 179 backfilled profiles were checked one by one against their chats (first customer messages,
stage, purchases).

| Outcome | Count | What was done |
| --- | --- | --- |
| Not a vendor | 75 | Profile deleted (offerings cascade). Won / Kishangarh customers, buyers asking for quotes, architects, a fitter, auto-reply bots and spam. Lead type set where the chat proves it (Reseller / Dealer, International Buyer, Home Buyer, Architect / Interior Designer, Marble Fitter), otherwise cleared so the classifier re-types the lead. |
| Service vendor | 7 | `vendor_kind = service` (transport, freight forwarding, façade audit, trademark, 3D design…). |
| Other | 1 | Granite processing machines. |
| Bogus offerings | 14 | Rejected — lead names, roles ("Processor", "Supplier"), truck sizes, "Wall", "stone". |
| Offerings added | 30 | Drafts from what the vendor said in chat (Toranto 2 cm, Meriene Black 2 cm, HPL sheets, tile adhesive, Italian / Indian marble…). |

Result: 111 vendors, 162 offerings (148 ai_draft, 14 rejected). 39 vendors still show "Nothing recorded yet":
their chats contain only auto-replies, so there is nothing to record — the name is the only evidence.

Still open: 178 leads typed as vendor by the old classifier have no vendor profile (nothing usable was
ever said). Leave them to the classifier or clear the type in bulk — owner decision.

Review tooling added so this never needs SQL again (web Vendors page, mobile, MCP):
`GET /vendors/review-queue` / `get_vendor_review_queue` (empty | drafts | unverified, each row with the
lead's first/last customer messages, stage, type, purchases), `GET /vendors/:id?includeChat=true`,
`DELETE /vendors/:id` / `delete_vendor` (with `leadCustomerTypeId` or `clearLeadCustomerType`),
`hasOfferings` / `verified` filters on the list. Supplier matching now gives a shared distinctive product
word a bonus over category words ("toranto marble" → Toranto 2 cm first, not "Italian marble").
