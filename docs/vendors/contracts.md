# Vendor suite: build contracts (2026-11-04)

Plan: `docs/vendors/vendor-suite-plan.md`. This file is the contract. Builders code against it and do not talk to each other. If you must deviate, write the change in your final report (do not silently change a shared file).

Foundation already in the worktree (do not rewrite, only extend where you own it):

| File | What |
|---|---|
| `backend/src/core/database/schema/vendors.ts` | new columns + tables `vendor_media`, `vendor_catalogues`, `vendor_outreach_campaigns`, all unions |
| `backend/src/core/database/migrations/0281_vendor_suite.sql` (+ `_journal.json` idx 275) | additive, IF NOT EXISTS |
| `backend/src/modules/vendors/vendor-suite.types.ts` | unions, value lists, limits, events, queues, job data, `MessagePhotoMatch`, `stripVendorMatches`, view types |
| `backend/src/modules/vendors/vendor-access.util.ts` | `canAccessVendorsFor`, `canAccessVendors`, `assertVendorsAccess`, `VendorsPageGuard`, `VENDORS_PAGE_GUARDS` |
| `backend/src/modules/vendors/dto/vendor.dto.ts` | `VendorQueryDto` extended; `VendorExportQueryDto`, `VendorBulkActionDto`, `VendorVerdictDecisionDto`, `MergeVendorsDto`, `ReprofileVendorDto`; `UpdateVendorDto` + `aiSummary/status/catalogueStatus`; offering DTOs + `quotedAt/categoryId` |
| `backend/src/modules/vendors/dto/vendor-media.dto.ts` | media / catalogue / photo-search DTOs |
| `backend/src/modules/vendors/dto/vendor-outreach.dto.ts` | outreach DTOs |
| Stubs (throw `NotImplementedException`) | `vendor-verdict.service.ts`, `vendor-profiler.service.ts`, `vendor-media.service.ts`, `vendor-catalogue.service.ts`, `vendor-photo-match.service.ts`, `vendor-outreach.service.ts`, `vendor-profile.processor.ts`, `vendor-media.processor.ts` |
| Controllers (wired; fill the TODO bodies) | `vendor-media.controller.ts`, `vendor-photo-match.controller.ts`, `vendor-outreach.controller.ts`; `vendors.controller.ts` now uses `VENDORS_PAGE_GUARDS` |
| `vendors.module.ts` | all providers / controllers, Bull queues `vendor-profile` + `vendor-media`, processors only when workers on, `forwardRef(TasksModule)` |
| `backend/src/modules/mcp/mcp-vendor-suite.tools.ts` / `.executor.ts` | empty tool list + executor stub, already registered in the catalog, `mcp.module.ts`, `mcp-executor.service.ts` |

## 0. Rules (all builders)

- **Language.** Every user-facing string in English: errors, bot replies, task titles, default templates. Web/app labels go only through i18n: web `webMore.vendors.*` in `frontend/src/i18n/app/webMore.ts`, mobile `mobileMore.vendors.*` in `frontend/src/i18n/app/mobileMore.ts`, each `{english, hinglish, hindi}`, then `node scripts/export-te-messages.mjs`. Never put Hinglish in code.
- **UI and MCP for everything.** Every setting and action is in the web UI, the mobile UI and on MCP, with the same permissions. MCP tools live in `mcp-vendor-suite.tools.ts` / `.executor.ts` (owner: be-core). Each one first calls `assertVendorsAccess(db, org, { userId: actor.userId, role: actor.role })`. The existing vendor tools in `mcp-coverage.executor.ts` (list_vendors & co.) get the same gate (be-core).
- **Partial updates.** Use `definedOnly()` (`shared/utils/defined-only.util.ts`) and never spread a DTO or MCP args over saved JSON. MCP args are validated with `validateMcpDto(Dto, args)`.
- **jsonb.** Use drizzle jsonb columns or `sql.json(x)` in postgres-js. Never `${JSON.stringify(x)}::jsonb`.
- **Dates in raw drizzle sql.** Pass `date.toISOString()` and cast `::timestamptz`.
- **AI and workers.**
  - Queues and loops do nothing when `vendorWorkersDisabled()` is true (`DISABLE_BACKGROUND_WORKERS=true` or tests). Enqueueing is allowed.
  - Every AI call goes through `aiCore` methods that check the spend cap (`assertSpendCapNotExceeded`). Catch the cap error and store it in `*_error`; do not retry it.
  - At most `VENDOR_MAX_ATTEMPTS` (3) tries per photo, offering and profile. The error text is kept.
  - Vision uses the org photo model: `photoReadModel(aiSettings)` passed as `{model}` to `generateStructuredFromMedia` / `generateJsonFromMedia`.
  - Embeddings use `aiCore.generateMultimodalEmbedding(org, {image} | {text})` (gemini-embedding-2, 3072 dims).
  - Cost guard: before AI work on photos or PDF pages, call `VendorsService.remainingDailyBudget(org, 'photos' | 'pages')` (§4.0).
- **Phones.** Foreign numbers are stored as `"+digits"`. Match on the last 10 digits (`phoneKey` in `vendor-offering-name.util.ts`).
- **Privacy.**
  - A vendor phone number never goes into `photoMatch`, an AI prompt or a customer reply.
  - `vendorMatches` are removed for viewers without the Vendors page (`stripVendorMatches`).
- **Soft-deleted leads.** Every vendor read joins `leads` and filters `leads.deleted_at IS NULL`.
- **Removed / merged profiles.**
  - `status = 'removed'` profiles are hidden everywhere except `tab=suggested_remove`, `?status=removed`, detail, and stats `removed`.
  - `ensureProfileForLead` must never set a removed profile back to active. The sweep skips leads whose profile is removed. People decided.
- **Design.** Design tokens only (no colour literals). Mantine semantic colours on the web; `AppTokens` / `AppTheme` on mobile.
- **Local work.** No compile, server, test run or commit in builder sessions. The lead runs type checks one at a time.

## 1. Data model (as migrated)

**`vendor_profiles`**, added columns:

| Column | Type / values | Meaning |
|---|---|---|
| `status` | `active` (default) \| `needs_check` \| `suggested_remove` \| `removed` | lifecycle |
| `verdict` | `goods_vendor` \| `service_vendor` \| `buyer` \| `auto_reply` \| `spam` \| `peer_business` \| `unclear` \| null | vendor check result |
| `verdict_confidence` | real 0–1 | |
| `verdict_reason` | text | one line in English with the evidence |
| `verdict_at` | timestamptz | |
| `verdict_source` | `rule` \| `ai` \| `human` | |
| `source` | `chat` \| `label` \| `customer_type` \| `group` \| `capture` \| `import` \| `manual` \| null | null on old rows; the backfill sets it |
| `ai_summary` | text | |
| `ai_summary_edited_at` | timestamptz | set by a person's PATCH; the profiler never overwrites the summary then |
| `ai_categories` | jsonb `string[]` | |
| `profiled_at` | timestamptz | |
| `profile_attempts` | int, default 0 | |
| `profile_error` | text | |
| `merged_into_id` | uuid, self FK, set null | |
| `catalogue_status` | `none` (default) \| `requested` \| `received` | |
| `catalogue_received_at` | timestamptz | |

Status rules:
- A keep verdict (`VENDOR_KEEP_VERDICTS`) leaves status as it is, or sets `needs_check` → `active`.
- A remove verdict (`VENDOR_REMOVE_VERDICTS`) sets `suggested_remove`.
- `unclear` sets `needs_check`.
- Only a person sets `removed` (`decide(..., 'not_vendor')`), or a merge does.
- The AI never overwrites a `verdict_source='human'` row unless `force`.

**`vendor_offerings`**, added columns:

| Column | Type / values | Meaning |
|---|---|---|
| `quoted_at` | timestamptz | when the rate was said: message / call time; set to now on a manual rate change |
| `evidence` | jsonb `VendorOfferingEvidence[]` `{kind: message\|call\|pdf\|website\|group\|manual, ref, excerpt}` | appended and deduped by `kind+ref`, at most 10 |
| `source` | `chat\|call\|pdf\|website\|group\|capture\|manual\|ai` | |
| `enrich_attempts` | int | |
| `enrich_error` | text | |

People's edits win: the AI never changes an offering with `status='confirmed'` or `reviewed_at IS NOT NULL`. It may still add evidence and a newer rate with a newer `quoted_at` to an `ai_draft` row.

**`vendor_media`**
- Unique `(vendor_id, content_hash)`. Insert with `onConflictDoNothing()`. A soft-deleted row blocks a re-add of the same bytes on purpose: deleted stays deleted.
- `source`: `chat | group | catalogue_pdf | website | upload`. `label_status`: `ai | edited`.
- Name shown = `product_name ?? ai_product_name`. Caption shown = `caption ?? ai_caption`.
- Partial indexes: `vendor_media_embed_search_idx` (embedded, not deleted) and `vendor_media_embed_pending_idx` (`embedded_at IS NULL AND deleted_at IS NULL AND embed_attempts < 3`).
- Storage keys: `vendors/<orgId>/<vendorId>/<uuid>.<ext>` (private bucket). Read links through `StorageService.signedDownloadUrl` / `resolveProxyMediaUrl`, never a public base URL.

**`vendor_catalogues`**
- `kind`: `pdf | website | images`. `status`: `queued → reading → done | failed`. `source`: `chat | group | upload | link`.
- Partial unique `(vendor_id, source_ref) WHERE source_ref IS NOT NULL`: insert with `onConflictDoNothing()` with no target (a re-delivered webhook does nothing).

**`vendor_outreach_campaigns`**
- `goal`: `catalogue | rates | custom`. `status`: `active | done | cancelled`. Also `assignee_ids` uuid[], `vendor_ids` uuid[], `repeat_days`.
- Tasks are rows in `tasks`:
  - `task_type = 'vendor_outreach'`, `source = 'vendor_outreach'`, `lead_id` = the vendor's lead.
  - `work_kind` is generated as `lead`, so the task shows in the Sales ("agent") tab.
  - `metadata: VendorOutreachTaskMetadata` = `{campaignId, vendorId, goal, outcome?, outcomeAt?, autoDone?, createdVia, createdById}`.
  - Index `tasks_vendor_outreach_campaign_idx` on `(organization_id, metadata->>'campaignId')`.

**`messages.metadata.photoMatch`** (`MessagePhotoMatch`):

```ts
{ at: ISO, matchMode: 'exact'|'similar'|'empty', topDistance: number|null, productIds: string[],
  vendorMatchCount?: number,
  vendorMatches?: { vendorId, name, city, offeringName, mediaId?, thumbUrl?, score }[] }
```

- Write it with a jsonb merge, `metadata = coalesce(metadata,'{}'::jsonb) || jsonb_build_object('photoMatch', ${sql.json(pm)})`. Do not overwrite the other metadata keys.
- `vendorMatchCount` is always written next to `vendorMatches`.
- Socket `message_updated` payloads always carry the **stripped** form: `stripVendorMatches` keeps `vendorMatchCount`. A client with the Vendors page then calls `GET /vendors/photo-match/:messageId`.
- `stripVendorMatches` (in `vendor-suite.types.ts`) keeps every key except `vendorMatches`.

## 2. Access

- All `/vendors*` and `/vendor-outreach*` routes use `@UseGuards(...VENDORS_PAGE_GUARDS)` and `@RequirePermissions(Permission.MANAGE_LEADS)`.
- The rule is `canAccessVendorsFor`:
  - owner, admin and a super admin viewing the tenant: always;
  - anyone else: when `allowed_nav_sections` is null or empty, or includes `'vendors'`.
- Non-HTTP code (inbox message reads, MCP) calls `canAccessVendors(db, org, {userId, role})` or `assertVendorsAccess`. The answer is cached for 30 s.
- Role rules on top of that:

| Action | Who |
|---|---|
| verdict decisions, bulk `not_vendor`, merge | owner, admin, manager |
| outreach create / update / cancel | owner, admin, manager |
| outreach outcome / send-request | the task's assignee, or owner, admin, manager |
| suite settings | owner, admin |

  Anyone else gets 403 `"Only owners, admins and managers can do this."` (settings: `"Only owners and admins can change vendor settings."`).

## 3. REST endpoints

Conventions:
- Ids are uuid; `:id` is a vendor profile id.
- Dates are ISO strings.
- File uploads are **raw bytes** (`Content-Type: application/octet-stream`, details in the query), the same as product uploads. Fastify has no multipart parser here; this deviates from "multipart" in the brief.
- JSON variants carry base64 `fileData` (MCP and small web uploads).
- The global `ValidationPipe` has `forbidNonWhitelisted`, so **every query param must be on the DTO**.

### 3.1 Vendors: `vendors.controller.ts` (be-core)

All static routes are declared above `GET :id`.

#### `GET /vendors`: list

Query is `VendorQueryDto`:

| Param | Meaning |
|---|---|
| `search` | |
| `product` | hybrid match |
| `category` | product_categories id, or label / ai category, case-insensitive |
| `city` | |
| `kind` | |
| `status` | profile status; LEGACY: `ai_draft\|confirmed\|rejected` here mean `offeringStatus` |
| `offeringStatus` | |
| `hasOfferings`, `verified`, `verdict`, `source` | |
| `hasPhotos`, `hasCatalogue`, `noChat` | |
| `tab` | `all` (default: hides removed and merged) \| `review` (status `needs_check`, or verdict null / `unclear`, not removed) \| `suggested_remove` |
| `sort` | `last_contact` (default, `NULLS LAST`) \| `products` (count of non-rejected offerings desc) \| `rate_date` (max quoted_at desc NULLS LAST) \| `name` (coalesce(company, lead name, contact) asc) \| `best_match` (needs `product`; keeps the hybrid rank; otherwise falls back to last_contact) |
| `cursor` | |
| `limit` | 1–100, default 25 |
| `withTotal` | |
| `page` | legacy |

Response:
- **Cursor mode** (no `page`): `{ items: VendorListItem[], nextCursor: string | null, total: number | null }`.
  - `total` only when `withTotal=true`.
  - The cursor is opaque base64url JSON of `{v: sortValue, id}` (keyset). For `best_match` it is `{o: offset}`.
- **Legacy mode** (`page` set; old APKs): `{ items, total, page, limit }`, with the same item shape.

`VendorListItem` is the existing `VendorView` fields plus:

```ts
status, verdict, verdictConfidence, verdictReason, verdictSource, source, aiSummary, aiCategories,
catalogueStatus, catalogueReceivedAt, mergedIntoId, profiledAt,
photoCount: number, catalogueCount: number, offeringCount: number,
thumbs: VendorMediaView[]          // ≤ VENDOR_LIST_THUMBS (4), from VendorMediaService.thumbsForVendors
latestRate: { offeringId, rawName, rate, rateUnit, currency, quotedAt } | null
matchScore?: number                // with product
hasChat: boolean                   // at least one customer message
```

`offerings[]` (existing) also gets `quotedAt`, `evidence`, `source`, `photoCount`.

#### `GET /vendors/stats`: whole-org numbers

The filters don't change them; they ignore removed, merged and soft-deleted leads.

```ts
{ vendors, withProducts, withPhotos, withCatalogue, needsReview, suggestedRemove, removed,
  draftOfferings, openOutreach /* open vendor_outreach tasks */, photos, photosPending /* not embedded, < 3 tries */ }
```

#### `GET /vendors/categories`: chips

- Returns `{ items: Array<{ key: string, label: string, categoryId: string|null, count: number }> }`.
- `count` = distinct active vendors with a non-rejected offering in that category (`category_id` / `category_label`), or with that value in `ai_categories`.
- `key` = categoryId, or the lower-cased label.
- Sorted by count desc, at most 40.

#### `GET /vendors/filters`

Unchanged. Its counts exclude removed vendors.

#### `GET /vendors/duplicates`

- Groups of active / needs_check profiles that share a phone (last 10 digits) or a conversation.
- Returns `{ groups: Array<{ key, vendors: Array<{id, name, city, phone, leadId, conversationId, offeringCount, photoCount, createdAt}> }> }`.

#### `GET /vendors/export`

- Query is `VendorExportQueryDto` (list filters plus `ids` = comma list).
- Returns `text/csv` with `Content-Disposition: attachment; filename="vendors-YYYY-MM-DD.csv"`.
- Columns: Name, Company, Contact, Phone, City, State, Country, Kind, Status, Verdict, Products (`;`-joined), Latest rate, Rate date, Photos, Catalogue, Last contact, Lead link.
- Max 5,000 rows. English headers.

#### `GET /vendors/settings` / `PATCH /vendors/settings`

- Owner and admin for PATCH. Stored in `organizations.settings.vendorSuite`. PATCH merges with `definedOnly`.

```ts
{ aiProcessing: boolean        // default true: verdict, profiler, photo describe/embed, catalogue reading
  photoMatch: boolean          // default true: match customer photos and save photoMatch
  vendorMatches: boolean       // default true: vendor matches under customer photos
  dailyPhotoLimit: number      // default 300 (photos described + embedded per day)
  dailyPageLimit: number       // default 200 (PDF / website pages read per day)
  usedToday: { photos: number, pages: number } }  // read-only in GET
```

- DTO `UpdateVendorSuiteSettingsDto` (be-core writes it in `vendor.dto.ts`): optional booleans, `dailyPhotoLimit` 0–5000, `dailyPageLimit` 0–2000.

#### `POST /vendors/bulk`

- Body is `VendorBulkActionDto`:
  - `action`: `verify | unverify | not_vendor | keep | recheck | reprofile`
  - `vendorIds`: 1–200
  - `leadCustomerTypeId?`, `clearLeadCustomerType?`
- Returns `{ action, updated: number, skipped: Array<{vendorId, reason}> }`.
- What each action does:
  - `recheck` → `VendorVerdictService.checkVendor` for each, sequentially, at most 50 per call; the rest are skipped with reason `"limit"`.
  - `reprofile` → `requestProfile(..., 'manual')`.
  - `not_vendor` / `keep` → `VendorVerdictService.decide`.

#### `GET /vendors/:id`: detail

Query: `includeChat?` (existing).

Returns `VendorDetail` = `VendorListItem` plus:

```ts
media: VendorMediaView[]                    // newest 60 (more via /vendors/:id/media)
catalogues: VendorCatalogueView[]
evidence: VendorEvidence & { calls: Array<{ at, direction, durationSeconds, transcriptExcerpt: string|null }> }  // always included
tasks: Array<{ id, title, status, dueAt, assignedToId, assigneeName, taskType, campaignId: string|null, outcome: string|null }>  // open + last 10 done on the lead
duplicates: Array<{ id, name, phone, city }>
mergedFrom: Array<{ id, name }>
```

#### Other vendor routes

| Route | Body / query | Does | Returns |
|---|---|---|---|
| `PATCH /vendors/:id` | `UpdateVendorDto` | `aiSummary`, `status` (active / needs_check only), `catalogueStatus` | `VendorDetail` |
| `POST /vendors/:id/check` | | runs the vendor check now (sync, spend cap) | `VendorVerdictResult & { status }` |
| `POST /vendors/:id/verdict` | `VendorVerdictDecisionDto` | `decision: not_vendor \| keep`. not_vendor: status `removed`, `verdict_source='human'`, vendor label / tag stripped, customer type set or cleared (same lead-side logic as `removeVendor`, but the row stays; `recordAiMistake` when the AI typed it). keep: status `active`, `verdict_source='human'`, verified | `VendorDetail` |
| `POST /vendors/:id/merge` | `MergeVendorsDto {sourceIds}` | merges into `:id` | `{ target: VendorDetail, merged: number, offeringsMoved, mediaMoved, cataloguesMoved }` |
| `POST /vendors/:id/reprofile` | `ReprofileVendorDto {withVerdict?}` | | `{ queued: boolean }` |
| `DELETE /vendors/:id` | | **unchanged**: still a hard delete for MCP `delete_vendor` back-compat. New UI uses `/verdict` | |
| `POST /vendors/:id/offerings`, `PATCH /vendors/offerings/:offeringId` | | `quotedAt`, `categoryId`; addOffering on conflict now **updates** the given fields (definedOnly) and appends evidence `{kind:'manual'}` | |

Merge details:
- Owner, admin or manager.
- Offerings move: on a `normalized_key` conflict the target's row wins, its nulls are filled from the source, and evidence and media_refs are merged.
- Media move through `VendorMediaService.moveToVendor`. Catalogues move.
- Each source gets status `removed` and `merged_into_id = :id`.
- The target gets empty fields filled and `notes` appended.

### 3.2 Media and catalogues: `vendor-media.controller.ts` (be-media)

| Route | Body / query | Returns |
|---|---|---|
| `GET /vendors/:id/media` | `VendorMediaQueryDto {offeringId?, q?, cursor?, limit≤100}` | `{ items: VendorMediaView[], nextCursor, total }`, newest first |
| `POST /vendors/:id/media/upload` | raw bytes; `?fileName&mimeType&offeringId?&productName?&caption?`; images only (jpeg / png / webp / heic → stored as jpeg), ≤ 15 MB | `{ media: VendorMediaView, duplicate: boolean }` |
| `POST /vendors/:id/media` | `AddVendorMediaDto {files[1..10]{fileName, mimeType, fileData? \| fileUrl?}, offeringId?, productName?}` | `{ added: number, items: VendorMediaView[], duplicates: number }` |
| `PATCH /vendors/media/:mediaId` | `UpdateVendorMediaDto {productName?, caption?, offeringId? \| null}` | `VendorMediaView` |
| `DELETE /vendors/media/:mediaId` | | `{ deleted: true }` (soft) |
| `POST /vendors/media/:mediaId/re-embed` | | `{ queued: boolean }` |
| `POST /vendors/photo-search` | see below | `{ items: VendorPhotoSearchHit[], queryCaption: string \| null }` |
| `GET /vendors/:id/catalogues` | | `VendorCatalogueView[]`, newest first |
| `POST /vendors/:id/catalogues/upload` | raw bytes, `?fileName&mimeType`; PDF or one image, ≤ 25 MB (`VENDOR_PDF_MAX_BYTES`) | `VendorCatalogueView` (status queued) |
| `POST /vendors/:id/catalogues/link` | `{url}` (http/https, safe-fetch rules) | `VendorCatalogueView` |
| `POST /vendors/:id/catalogues` | JSON `AddVendorCatalogueDto {kind?, url? \| fileData+fileName+mimeType}` | `VendorCatalogueView` |
| `GET /vendors/catalogues/:catalogueId` | | `VendorCatalogueView` |
| `POST /vendors/catalogues/:catalogueId/retry` | | `VendorCatalogueView` (back to queued; only failed or done) |

Notes:
- `PATCH /vendors/media/:mediaId`: setting `productName` or `caption` sets `label_status='edited'`. `offeringId` must belong to the same vendor (else 400 `"That product belongs to another vendor."`).
- `POST /vendors/photo-search` takes one of two bodies:
  - raw image bytes with `?mimeType&limit≤50`, or
  - JSON `VendorPhotoSearchDto`: exactly one of `messageId | mediaId | fileData(+mimeType) | fileUrl`, plus `limit`.

  Vendors are grouped, best first. `queryCaption` is the photo-model caption of the query (shown as "Looks like: …"). Distances above `VENDOR_PHOTO_MAX_DISTANCE` are dropped.

### 3.3 Outreach: `vendor-outreach.controller.ts` (be-flows)

| Route | Body / query | Returns |
|---|---|---|
| `GET /vendor-outreach/campaigns` | `?status=active\|done\|cancelled\|all` (default active) | `{ items: Array<Campaign & { progress: VendorOutreachProgress }> }` |
| `POST /vendor-outreach/preview` | `PreviewVendorOutreachDto {vendorIds? \| filter?, assigneeIds[1..20]}` | `{ vendorCount, perAgent: [{userId, count}], skipped: [{vendorId, reason}] }` |
| `POST /vendor-outreach/campaigns` | `CreateVendorOutreachDto` = preview fields + `name`, `goal?`, `messageTemplate?`, `dueAt`, `repeatDays?` (30–365), `priority?` | `{ campaign, tasksCreated, skipped }` |
| `GET /vendor-outreach/campaigns/:id` | | `{ campaign, progress, tasks: VendorOutreachTaskView[] }` |
| `GET /vendor-outreach/campaigns/:id/progress` | | `VendorOutreachProgress` |
| `PATCH /vendor-outreach/campaigns/:id` | `UpdateVendorOutreachDto` (definedOnly; `status: cancelled` cancels open tasks) | `Campaign` |
| `POST /vendor-outreach/tasks/:taskId/outcome` | `VendorOutreachOutcomeDto {outcome, note?}`; any outcome completes the task (`completed_reason` = outcome) | `{ taskId, outcome, status }` |
| `POST /vendor-outreach/tasks/:taskId/send-request` | `VendorOutreachSendDto {text?}`; sends in the vendor chat as the agent through the normal inbox send path (respects the WhatsApp window rules) | `{ messageId, conversationId, text }` |

Preview and create rules:
- `filter` uses the GET /vendors filter fields.
- At most 500 vendors.
- Skipped reasons: `removed`, `no_phone`, `open_outreach_task` (that vendor already has an open vendor_outreach task), `deleted_lead`.
- Create:
  - splits vendors round-robin over the assignees after sorting by city, then name;
  - one task per vendor, title `"Ask <name> for their catalogue"` (or `"…for their latest rates"`);
  - **never changes the lead owner** (no `syncLeadOwnerToTaskAssignee` / `onLeadReassign`);
  - sets `catalogue_status='requested'` for goal catalogue.
- Default English templates by goal:
  - catalogue: `"Hello {name}, could you please send your latest catalogue with photos and rates?"`
  - rates: `"Hello {name}, could you please share your latest rates?"`

Tasks board (be-flows, `tasks/escalation-task.service.ts` + `tasks.controller.ts`):
- `GET /tasks/board` and `GET /tasks` accept `campaignId`, which filters `task_type='vendor_outreach' AND metadata->>'campaignId'=…`.
- Facets list the active campaigns.
- MCP `list_tasks` / `get_task_board` get `campaignId` too.

### 3.4 Photo match: `vendor-photo-match.controller.ts` (be-flows)

| Route | Returns |
|---|---|
| `GET /vendors/photo-match/:messageId` | `MessagePhotoMatch \| null`, full, with `vendorMatches`; thumbUrls fresh |
| `POST /vendors/photo-match/:messageId/ask/:vendorId` | `{ vendorId, leadId, conversationId, draftText, attachment: {storageKey, url, mimeType} \| null }` |

- `draftText` is in English: `"Hello, do you have this? Please share the rate and stock."`
- The client opens the vendor chat with the draft and the photo. **The agent presses send.**

Message reads (be-flows, `inbox/inbox.service.ts`):
- `getMessages` (and any other message list API) maps each message through `stripVendorMatches` unless `canAccessVendors(db, org, viewer)`.
- `message_updated` socket payloads are always stripped.

## 4. Service methods

### 4.0 VendorsService (be-core), new or changed public methods

```ts
list(org, q: VendorQueryDto): Promise<{items, nextCursor, total} | {items, total, page, limit}>
stats(org): Promise<VendorStats>
categories(org): Promise<{ items: Array<{key,label,categoryId,count}> }>
duplicates(org): Promise<{ groups: ... }>
exportCsv(org, q: VendorExportQueryDto): Promise<string>
bulk(org, actor: {userId, role}, dto: VendorBulkActionDto): Promise<{action, updated, skipped}>
merge(org, targetId, sourceIds: string[], actor: {userId, role}): Promise<{target, merged, offeringsMoved, mediaMoved, cataloguesMoved}>
get(org, id, opts): Promise<VendorDetail>
getSuiteSettings(org): Promise<VendorSuiteSettings>
updateSuiteSettings(org, actor, dto): Promise<VendorSuiteSettings>
/** Photos described+embedded today (vendor_media.embedded_at today) / pages read today (sum vendor_catalogues.pages finished today) vs limit; 0 when aiProcessing is off. */
remainingDailyBudget(org, kind: 'photos' | 'pages'): Promise<number>
/** Vendor for a lead / phone (active or needs_check; null for removed). */
findVendorByLead(org, leadId): Promise<{ id, leadId, conversationId, company, status } | null>
findVendorByPhone(org, phone): Promise<{ id, leadId, conversationId, company, status } | null>
/** Create a lead (foreign phones "+digits", source per caller) + profile when no vendor has this phone. */
ensureVendorForPhone(org, input: { phone, company?, contactName?, city?, source: VendorProfileSource, userId?: string|null }): Promise<{ vendorId, leadId, created: boolean }>
ensureProfileForLead(org, leadId, patch & { source?: VendorProfileSource })   // existing + source; never reactivates removed
recordOfferingsFromAi(org, leadId, items, ctx & { source?: VendorOfferingSource, evidence?: VendorOfferingEvidence, quotedAt?: Date })  // existing + fixes: media dedupe, sql.json
```

Other be-core fixes:
- The sweep: open leads only, newest lead per chat, dedupe by phoneKey, also customer-type vendors, never a removed profile. It now sets `source`.
- The self-heal: `enrich_attempts < 3`, and it saves `enrich_error`.
- `addOffering` conflict now updates the given fields.
- `deleted_at` filters added.
- The MCP `list_vendors` path uses `validateMcpDto`.

### 4.1 VendorVerdictService (be-core): `vendor-verdict.service.ts`

```ts
preFilter(org, vendorId): Promise<VendorVerdictResult | null>
checkVendor(org, vendorId, opts?: { force?: boolean }): Promise<VendorVerdictResult>
decide(org, vendorIds, decision: 'not_vendor'|'keep', userId, opts?: { leadCustomerTypeId?, clearLeadCustomerType?, note? }): Promise<{ updated, skipped: string[] }>
```

- `preFilter` fires on:
  - the same customer text ≥ 3 times with no other text → `auto_reply`;
  - an Auto-Reply / Greeting Sender / Type: Junk / Non-Stone Business label → `auto_reply` / `spam`;
  - `auto_reply_bot` customer type → `auto_reply`;
  - customer text equal to one of our own outgoing texts → `peer_business`, reason "bot echo".
- `checkVendor` uses the AI model `medium` effort. Inputs: the first 8 and last 12 customer messages, call transcript excerpts (≤ 3), photo captions (≤ 10), labels, customer type and stage.
- Output: verdict, confidence 0–1, reason (one English line quoting the evidence).

### 4.2 VendorProfilerService (be-core): `vendor-profiler.service.ts` + `vendor-profile.processor.ts`

```ts
requestProfile(org, vendorId, reason: VendorProfileReason, opts?): Promise<{ queued }>
profileVendor(org, vendorId, opts?: { withVerdict?, force? }): Promise<{ offerings, summary, skipped? }>
@OnEvent(VENDOR_PROFILE_REQUESTED_EVENT) onProfileRequested(e)   // → requestProfile
@OnEvent('assistant.call_transcribed') onCallTranscribed(e: AssistantCallTranscribedEvent)  // vendor lead → requestProfile(..., 'call_transcript')
```

- `requestProfile` queues jobId `vendor-profile-<vendorId>` with delay `VENDOR_PROFILE_DEBOUNCE_MS`. If a delayed job exists, keep it (debounce). It returns `queued: false` when `aiProcessing` is off.
- `profileVendor` sources:
  - customer messages (≤ 60 newest), with message ids for evidence;
  - transcripts (≤ 5);
  - `vendor_media` names and captions;
  - catalogue rows. be-media stores them as offerings with `source='pdf'|'website'` directly, so the profiler only reads them for the summary.
  - website text.
- Writes:
  - offerings through `recordOfferingsFromAi` with `evidence` and `quotedAt` = message time;
  - `ai_summary`, skipped when `ai_summary_edited_at` is set (PATCH `aiSummary` sets it to now; PATCH `aiSummary: null` clears both);
  - `ai_categories`, `profiled_at`; `profile_attempts` + 1 on failure.
- `withVerdict` → `checkVendor` first. Verdicts in `VENDOR_REMOVE_VERDICTS` skip offering extraction.
- Processor concurrency 2. Job options: `attempts: 1` (retries are counted in the row), `removeOnComplete: 1000`, `removeOnFail: 1000`.

### 4.3 VendorMediaService (be-media): `vendor-media.service.ts` + `vendor-media.processor.ts`

The signatures are in the stub; keep them. Behaviour:

- **`ingestInboundMessage(org, msg)`**
  1. Find the vendor by `leadId` (`VendorsService.findVendorByLead`); none, or removed → `{vendorId:null}`.
  2. image → `addFromRefs(source 'chat', sourceRef messageId)`.
  3. `application/pdf` → `VendorCatalogueService.createFromRef(source 'chat')`.
  4. Links in text (http/https, not our own domains, not wa.me) → `createFromLink(source 'chat')`, at most 2.
  5. Then emit `VENDOR_CATALOGUE_RECEIVED_EVENT` when anything was added (kind `images` | `pdf` | `website`), and `VENDOR_PROFILE_REQUESTED_EVENT` (reason `media` / `catalogue` / `message`).
  6. Text-only messages emit only the profile request.
- **`addFromRefs`**: reads the bytes (`StorageService.readObject` / `resolveProviderMediaPayload`), computes the sha256 hash, inserts `onConflictDoNothing`, enqueues the embed. Videos are skipped (plan: photos only).
- **`@OnEvent(VENDOR_MEDIA_ADDED_EVENT) onMediaAdded(e)`** → `addFromRefs`.
- **`embedMedia`**:
  - stop if `remainingDailyBudget(org,'photos') <= 0`. Leave `embed_error='daily_limit'` and do not count an attempt; the nightly sweep requeues.
  - `generateJsonFromMedia` with the photo model: `{productName, caption, tags[]}`, English.
  - then `generateMultimodalEmbedding({image})`;
  - store `embedding`, `embedded_at`; `embed_attempts + 1` on failure.
- **Sweep** (`onModuleInit` interval, workers on only): requeue rows from `vendor_media_embed_pending_idx`, 50 per 10 min.
- **`searchByVector`**:

  ```sql
  SELECT ... 1 - (embedding <=> qv) ... WHERE org AND deleted_at IS NULL AND embedding IS NOT NULL
  AND distance < maxDistance
  ```

  joined to active, non-deleted-lead vendors. Group by vendor (≤ 4 photos each), order by best score, `limit` vendors (default 20).
- **`thumbsForVendors`**: newest non-deleted photos, `perVendor` default 4, with signed `thumbUrl` (use `photoPreview` / `?w=320` like products).
- **PDF / website utils** (be-media owns `vendor-pdf.util.ts`, `vendor-website.util.ts`):
  - pdfjs is ESM-only. Load it like `videos/hyperframes-renderer.service.ts`:

    ```ts
    const dynamicImport = new Function('m', 'return import(m)') as (m: string) => Promise<any>;
    let pdfjsPromise: Promise<any> | null = null;
    const loadPdfjs = () => (pdfjsPromise ??= dynamicImport('pdfjs-dist/legacy/build/pdf.mjs'));
    ```

  - Pull the embedded images through the operator list (`paintImageXObject`) → `page.objs.get` → raw RGBA / RGB → `sharp(raw, {raw:{width,height,channels}}).jpeg()`. Keep images ≥ `VENDOR_MIN_IMAGE_PX`, dedupe by hash.
  - Page text comes from `getTextContent()`.
  - Gemini reads product rows from the PDF itself (`generateJsonFromMedia` inline, ≤ 25 MB, else first 60 pages' text) as `{rows:[{name, grade, sizes, thickness, rate, rateUnit, currency, page}]}`.
  - Each photo gets the product name from its page.
  - Not mupdf (AGPL).

### 4.4 VendorCatalogueService (be-media): `vendor-catalogue.service.ts`

The signatures are in the stub. Behaviour:
- Every `create*` inserts status `queued` and adds job `VENDOR_CATALOGUE_READ_JOB` (jobId `vendor-catalogue-<id>`, attempts 2, exponential backoff).
- **`readCatalogue`**:
  1. Set `status='reading'`.
  2. Read: pdf → util; website → `safe-fetch` + `page-extract` on the home page plus ≤ `VENDOR_WEBSITE_MAX_PAGES` same-site product or gallery pages, with Puppeteer only for empty pages (20 s, one at a time); images → media rows.
  3. Write offerings with `source 'pdf'|'website'` and `evidence {kind, ref: '<catalogueId>#p<page>' | url, excerpt}` through `VendorsService.recordOfferingsFromAi`.
  4. Write photos through `VendorMediaService.addFromBuffer(source 'catalogue_pdf'|'website', catalogueId, pageNumber, productName)`.
  5. Set `pages`, `products_found`, `photos_found`, `status='done'`, `finished_at`.
  6. Set the vendor's `catalogue_status='received'` and `catalogue_received_at`.
  7. Emit `VENDOR_PROFILE_REQUESTED_EVENT` (reason `catalogue`).
- On error: `status='failed'`, `error` (English, short).
- Respect `remainingDailyBudget(org,'pages')`: cut the pages to what is left. When 0, fail with `"Daily page limit reached; try again tomorrow."` (retry is allowed).

### 4.5 VendorPhotoMatchService (be-flows): `vendor-photo-match.service.ts`

Signatures are in the stub.

**`matchCustomerPhoto`**
1. Skip when `settings.vendorSuite.photoMatch === false`, the message already has `photoMatch` (unless `force`), or the lead is a vendor.
2. Embed once.
3. Stock: `ProductEmbeddingService.searchSimilarByImage`; reuse the vector if you add a `searchByVector` there (be-flows may add it to products, as "products hooks").
4. When the stock result is empty, or its top distance is > `VENDOR_STOCK_WEAK_DISTANCE`, and `vendorMatches !== false`:
   - `VendorMediaService.searchByVector(org, vec, {limit: 5})`;
   - plus offering text hits: `findSuppliersForProduct(org, caption, {queryEmbedding})`, with a photo-distance cut-off `VENDOR_PHOTO_MAX_DISTANCE`.
   - Merge by vendor, top 5, **no phone**.
5. Save to `messages.metadata.photoMatch` (jsonb merge).
6. Emit a stripped `message_updated`.

The hook goes in the inbound path in `inbox.service.ts`, for every customer image (AI on or off), fire-and-forget, behind the queue/worker switch: run inline only when workers are on, or enqueue on an existing inbox queue.

**`ai-agent.service.ts`** (be-flows):
- The photo pre-match may reuse the saved `photoMatch.productIds`.
- `vendorMatches` must never be read into the prompt.
- Vendor chats: replace the `ensureProfileForLead(..., {media})` call with `VendorMediaService.ingestInboundMessage`.

### 4.6 VendorOutreachService (be-flows): `vendor-outreach.service.ts`

- Signatures are in the stub. Plus `@OnEvent(VENDOR_CATALOGUE_RECEIVED_EVENT) onCatalogueReceived(e)`: open `vendor_outreach` tasks of that vendor with goal `catalogue` are completed with `outcome='catalogue_received'`, `autoDone=true`.
- Repeat: a daily tick (workers on only). For campaigns with `repeat_days`, when the last task for a vendor was done ≥ repeat_days ago, create a new task in the same campaign.
- Vendor guard (`vendor-guard.ts`, `tasks/escalation-task.service.ts`):
  - `task_type='vendor_outreach'` / `source='vendor_outreach'` is allowed through `skipForVendorOrStopLabel` and `decideVendorGuard`.
  - Agent-set follow-up dates on vendor leads (`onScheduledFollowupDue`) create a task again.
  - `createWorkplaceTask` on a vendor lead does **not** move the lead owner. Skip `syncLeadOwnerToTaskAssignee` when the lead is a vendor.

### 4.7 Group intake (be-flows): `block-bot/*`

- New group action type `vendor_intake`. Register it in every list (`GroupActionType`, `resolveGroupActionConfig`, DTO `@IsIn`, `GroupBotJobPayload.actionType`, MCP `update_group_actions` text / enum, `GroupActionsModal.tsx` + the i18n key `webMore.groups.tVendorIntake`).
- It uses the draft flow like `create_product`:
  1. `readVendor` gets `{vendorPhone, company, city, offerings[]}`.
  2. `saveVendor` → `VendorsService.ensureVendorForPhone(source 'group')`, then `VendorMediaService.addFromRefs(source 'group')`, offerings with `source 'group'`; PDFs and links go to `VendorCatalogueService`.
  3. One English reply line: `"Saved 3 products and 5 photos for Rolex Marbles."`
  4. Undo and reply-to-edit like products (extend `SavedRun.action_type`).

## 5. Backfill script (be-core): `backend/src/scripts/backfill-vendor-suite.ts`

Run on prod once, right after the merge:

```
node dist/src/scripts/backfill-vendor-suite.js [--org <id>] [--dry-run] [--steps sweep,source,verdict,media,profile,pdf] [--limit N]
```

- `DISABLE_BACKGROUND_WORKERS=true` is set by the **first import**, before AppModule (memory rule), and through `docker -e`. The script calls the service methods directly, not the queues.
- Safe, idempotent and resumable: every step skips rows already done.
  - `source` set
  - `verdict_at` set (unless `--force`)
  - `vendor_media` hash exists
  - `profiled_at` set
  - catalogue `source_ref` exists
- Order: steps run in the order given. Progress is logged every 25 rows. Ctrl-C is safe.
- `--dry-run` prints per step:
  - counts to do;
  - estimated cost in USD: photos × (caption ≈ $0.0004 + embed ≈ $0.0002), verdicts × ≈ $0.004, profiles × ≈ $0.006, PDF pages × ≈ $0.001;
  - the org's spend-cap headroom.

  It writes nothing.
- Steps:

| Step | Does |
|---|---|
| `sweep` | the fixed sweep (open leads, newest per chat, phone dedupe, type-only vendors) |
| `source` | set `source` from the lead: capture → `capture`, label → `label`, customer type → `customer_type`, else `chat` |
| `verdict` | `checkVendor` |
| `media` | old customer image messages on vendor chats → `addFromRefs` |
| `profile` | `profileVendor` |
| `pdf` | old PDF messages → `createFromRef`, then `readCatalogue` inline |

- Stops at the spend cap, printing where to resume.
- Never sets status `removed` and never deletes.

## 6. MCP tools (be-core): `mcp-vendor-suite.tools.ts` / `.executor.ts`

Scopes: reads `leads.read`, writes `leads.write`. Every tool is gated by `assertVendorsAccess`, plus the role rules in §2.

| Tool | Maps to |
|---|---|
| `get_vendor_stats` | `VendorsService.stats` |
| `list_vendor_categories` | `categories` |
| `list_vendor_duplicates` | `duplicates` |
| `check_vendor` | `VendorVerdictService.checkVendor` |
| `decide_vendor_verdict` {vendorIds[], decision, leadCustomerTypeId?, clearLeadCustomerType?} | `decide` |
| `bulk_vendor_action` | `bulk` |
| `merge_vendors` {targetId, sourceIds} | `merge` |
| `reprofile_vendor` {vendorId, withVerdict?} | `requestProfile` |
| `export_vendors` (filters; returns CSV text, ≤ 2,000 rows) | `exportCsv` |
| `get_vendor_settings` / `update_vendor_settings` | suite settings |
| `list_vendor_photos` | `VendorMediaService.list` |
| `add_vendor_photos` (files base64 / fileUrl) | `addFromBuffer` |
| `update_vendor_photo` | `update` |
| `delete_vendor_photo` (`confirm=true`) | `remove` |
| `search_vendors_by_photo` {messageId \| mediaId \| fileData+mimeType \| fileUrl} | `searchByImage` |
| `list_vendor_catalogues` / `add_vendor_catalogue` {vendorId, url \| fileData+fileName+mimeType} / `retry_vendor_catalogue` | catalogue service |
| `list_vendor_outreach` / `preview_vendor_outreach` / `create_vendor_outreach` / `get_vendor_outreach` / `update_vendor_outreach` / `set_vendor_outreach_outcome` / `send_vendor_outreach_request` | outreach service (`via 'mcp'`) |
| `get_message_photo_match` {messageId} / `ask_vendor_draft` {messageId, vendorId} | photo-match service |
| `list_vendors` (existing, in coverage) | gains `sort`, `tab`, `cursor`, `category`, `offeringStatus`, `verdict`, `source`, `hasPhotos`, `hasCatalogue`, `noChat`, `withTotal` (validateMcpDto) |

Also update `ai-orchestration-guide.ts` and `list_capabilities` text for the new tools, and add the MCP hints card on the Vendors page.

## 7. Who owns which files

| Builder | Files |
|---|---|
| **be-core** | `vendors.service.ts`; `vendors.controller.ts`; `dto/vendor.dto.ts` (also `UpdateVendorSuiteSettingsDto`); `vendor-verdict.service.ts`; `vendor-profiler.service.ts`; `vendor-profile.processor.ts`; `vendor-capture.*` (source='capture'); `scripts/backfill-vendor-suite.ts`; `mcp/mcp-vendor-suite.*` + the gate on vendor tools in `mcp-coverage.executor.ts` / `.tools.ts`; the `assistant.call_transcribed` hook (listener inside the profiler; do not edit assistant files) |
| **be-media** | `vendor-media.service.ts`; `vendor-media.controller.ts`; `vendor-media.processor.ts`; `vendor-catalogue.service.ts`; `dto/vendor-media.dto.ts`; new `vendor-pdf.util.ts`, `vendor-website.util.ts` (+ specs allowed, not run) |
| **be-flows** | `block-bot/*` + `evolution/utils/group-action.util.ts` + `evolution/dto/group-action-config.dto.ts` + the `vendor_intake` group MCP text; `vendor-photo-match.service.ts` / `.controller.ts`; `vendor-outreach.service.ts` / `.controller.ts`; `dto/vendor-outreach.dto.ts`; `vendor-guard.ts`; `tasks/escalation-task.service.ts` + `tasks/tasks.controller.ts` (campaignId filter, vendor bypass, no owner move); `inbox/inbox.service.ts` (inbound hooks, strip); `ai/services/ai-agent.service.ts`; products hooks (`product-embedding.service.ts` `searchByVector` export only) |
| **Shared, append-only** | `vendors.module.ts`: add imports / providers you need, one line each, with `forwardRef` for module cycles. `vendor-suite.types.ts`: append only, never change existing names. |
| **web / mobile** (later) | web: `frontend/src/app/dashboard/vendors/**`, `frontend/src/services/vendors.service.ts`, inbox photo panel, i18n `webMore.vendors.*`. mobile: `mobile/lib/features/vendors/**`, `api_service.dart` vendor methods, chat panel, i18n `mobileMore.vendors.*`. Same features on both. |

Cross-builder calls go only through the method signatures above. A stub that is still unimplemented throws `NotImplementedException`. Callers wrap fire-and-forget calls in `.catch()` so a missing piece never breaks the inbound pipeline.
