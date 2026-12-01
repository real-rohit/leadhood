# Meta 360 — ads → lead → chat → order, one signup (plan)

Owner goal (2026-11-11): every VentaIQ client connects **all** of its Meta assets with **one**
"Continue with Facebook" (WhatsApp, Page, Instagram, ad account, lead forms, catalog, dataset),
and VentaIQ runs the full loop: run ads → capture every lead instantly → AI/agent chat →
quote/PI → order/payment → send real results back to Meta (CAPI) → ROI per ad → better ads.
Target: clients sell 2x–20x more because no lead is lost and Meta optimises for real sales.

Meta app: **VentaIQ, App ID 2186641002210322** (Stone Expert portfolio 111429131792519),
Published 2026-11-11. Access Verification was retired by Meta (2026-10-10) — only Business
Verification (done) + App Review (advanced access per permission) remain.
Use cases on the app: WhatsApp, Messenger, Instagram, Page, Marketing API (ads), ad performance,
lead ads, Catalog.

## What exists today (inventory 2026-11-11)
- **WhatsApp Cloud API**: Embedded Signup v4 (`MetaCloudConnectPanel`, `connectMetaCloudEmbedded`),
  webhook `webhooks/meta-whatsapp` (signature checked), templates, inbox, AI replies. Live on prod
  with the test number.
- **Page + Instagram**: Facebook Login for Business (`social/accounts/meta-connect.service.ts`,
  `META_LOGIN_CONFIG_ID`), page tokens saved plain in `messenger_instances` / `instagram_instances`;
  webhooks `webhooks/messenger`, `webhooks/instagram` (**no signature check**); DMs + comments go into
  the same inbox/AI pipeline; publishing, comments, IG insights. One IG per org; webhook routing by
  `findFirst(pageId)`.
- **Ads**: manual paste of ad-account token (`meta_ads_connections.access_token`, plain, echoed to the
  browser). Hourly insights sync, Ad ROI funnel (CPL / cost per qualified / visit / sale), cost
  alerts + pause ad, audiences (seed/lookalike/exclusion), boost post, catalog sync (INR only).
- **Lead forms**: hourly **polling** only; a form lead is only matched to an existing CRM lead by phone
  — **never creates a lead** on its own.
- **CAPI**: Lead/Qualified/Visit/Purchase (forms) and LeadSubmitted/QualifiedLead/Purchase (CTWA),
  sent only at the end of the hourly sync, 7-day window, Purchase value = `customer_purchases.value`
  (often 0), INR hard-coded; PI accept/payment send nothing; Messenger/IG ad leads get no CAPI.
- Graph version mixed (v21 / v23 constants).

## Workstreams (run in parallel, separate worktrees/branches)

### WS1 — One Meta connection per org (foundation)
- New table `meta_business_connections` (org, meta business id, user id, **encrypted** long-lived
  token + business-integration system-user token when given, granted scopes, expiry, status,
  selected asset ids: waba/phone ids, page ids, ig ids, ad account ids, catalog ids, dataset ids).
- `MetaTokenService.get(orgId, purpose)` → best token for `ads | leads | page:<id> | ig:<id> |
  waba:<id> | catalog | dataset`; existing lookups (meta_ads_connections, messenger/instagram
  instances, whatsapp metadata) call it first and keep their old source as fallback.
- One wizard "Connect Meta" (web + MCP status/tools): FB.login with ONE config id
  (`META_UNIFIED_CONFIG_ID`, all permissions + WhatsApp Embedded Signup extras), discovery of every
  asset the user granted (businesses → ad accounts, pages+IG, WABAs+numbers, catalogs, datasets),
  owner ticks what to use → creates/updates messenger/instagram instances, meta_ads_connection,
  whatsapp instance (embedded signup session info), catalog + dataset ids. Multi-page / multi-IG per
  org. Token health check + "reconnect" banner 7 days before expiry.
- Stop echoing tokens to the browser; encrypt page tokens at rest (social-crypto util).

### WS2 — Lead ads in real time → lead → first reply in seconds
- `leadgen` Page webhook (subscribe `leadgen` on connect), fetch `/{leadgen_id}` with the leads token,
  **create** the CRM lead (or merge by phone), source `meta_form`, attribution row, field mapping,
  routing rules, instant WhatsApp template / Messenger reply + AI chat start, tasks only per
  "AI first" rule. Polling stays as a catch-up (dedupe by leadgen id).
- Lead quality signals per form/ad (spam/duplicate/out-of-area) feed CAPI WS3.

### WS3 — Conversions API real-time + real order value + ROAS
- Event-driven sends (lead created, stage → qualified, visit form, PI sent/accepted, payment
  received, won, lost/disqualified) through one queue; keep dedupe table; send within minutes (Meta's
  7-day event age limit stops mattering).
- Purchase value from PI `grand_total` / payments (currency from PI), repeat orders as new Purchase
  events (dedupe key per PI/payment), partial payments optional.
- Channels: lead forms, CTWA (ctwa_clid), Messenger/IG ad referrals (page_id + PSID), website
  (`fbc`/`fbp`/`fbclid` + UTM capture on catalog/share links and site forms).
- Dashboard: ROAS, revenue per campaign/adset/ad, adset-level spend, lead→order time.

### WS4 — Ads manager inside VentaIQ (create, optimise, scale)
- Create campaigns from VentaIQ with the unified token: Click-to-WhatsApp, Instant Form, Messenger/IG
  DM ads, catalog (Advantage+) ads; AI writes copy/creative from products + past winners; budgets,
  audiences (seed/lookalike/exclusion from CRM results).
- Auto-rules: pause ads with high cost per qualified/sale, raise budget on winners (owner approval
  first, then auto), daily AI ads brief; all on MCP + web.

### WS5 — Webhook security, multi-asset routing, Graph version
- `x-hub-signature-256` check on Messenger/IG webhooks with `META_APP_SECRET` (legacy per-instance
  `app_secret` as fallback), unique (page_id) / (ig_id) routing per org, many IG accounts per org,
  one `metaGraphVersion()` everywhere (v23+), page-token health checks for Messenger.

### WS6 — Catalog + order in chat
- Catalog sync currency from org, product sets, WhatsApp catalog/product messages, IG/FB shop
  links; cart/“order” in chat → draft PI (existing `draft_proforma`) → payment link → CAPI Purchase.

### WS8 — Social media suite on the one-click token (FB + Instagram)
- Every granted permission becomes a feature (owner rule 2026-11-11: no permission without a feature):
  FB Page + IG publishing (posts, reels, stories, carousels, scheduling, AI captions), comments
  inbox (reply/hide/delete, AI drafts, private reply → DM → WhatsApp), DMs with the Human Agent tag
  (7-day human window), Page + IG insights dashboards (read_insights, instagram_manage_insights),
  hashtag / public content search (Instagram Public Content Access), mentions, shopping product
  tags on IG posts (instagram_shopping_tag_products), competitor/business discovery.
- UI/UX polish on the Social pages, MCP tools + hints for each.

### WS7 — App Review package (owner submits)
- Permission list + use-case texts + screencast scripts for: whatsapp_business_messaging,
  whatsapp_business_management, business_management, pages_show_list, pages_messaging,
  pages_manage_metadata, pages_read_engagement, pages_manage_posts, pages_manage_engagement,
  pages_read_user_content, pages_manage_ads, leads_retrieval, ads_management, ads_read,
  instagram_basic, instagram_manage_messages, instagram_manage_comments, instagram_content_publish,
  instagram_manage_insights, catalog_management. Keep `meta-tech-provider/03-meta-form-texts.md` true.

## Rules for every workstream
- Owner rules: every feature also on MCP (same permissions) + MCP hints entry; every setting has a
  web control + i18n (English strings, Hinglish/Hindi via i18n); English app text only.
- One compile at a time on this 8 GB laptop: take the lock
  `until mkdir /tmp/ventaiq-tsc.lock 2>/dev/null; do sleep 20; done` … `rmdir /tmp/ventaiq-tsc.lock`
  around `tsc --noEmit` / jest; no dev servers without the lock.
- Migrations: WS1 0316–0319, WS2 0320–0321, WS3 0322–0324, WS4 0325–0327, WS5 0328–0329,
  WS6 0330–0331 (renumber at merge if master moved). `IF NOT EXISTS`, additive only.
- Branch `feat/meta360-wsN`, worktree `~/Desktop/ventaiq-meta360-wsN`; commit often; push the branch;
  the lead session reviews, boot-tests and merges to master (owner rule: direct to master after tests).
- New Meta calls use the WS1 token service when it exists; until WS1 lands, keep the current token
  source behind a small local function so the swap is one line.

## Order / status
| WS | Status |
|---|---|
| WS1 foundation | built on `feat/meta360-ws1` (migration 0316; tsc + focused jest green; not boot-tested, real Meta sign-in not tried). Config `META_UNIFIED_CONFIG_ID` / `NEXT_PUBLIC_META_UNIFIED_CONFIG_ID` = 2478992035963463. Use `MetaTokenService.get(orgId, purpose)` for every new Meta call. Left for WS5: readers that still take the org's first Instagram account, page tokens in instance rows still plain. |
| WS2 lead ads realtime | todo |
| WS1 foundation | todo |
| WS2 lead ads realtime | built on `feat/meta360-ws2` (2026-11-11), waits for boot test + merge. Migration 0320. Off by default per org: Meta Ads settings → Leads from Meta forms (create leads, auto-reply, import) / MCP `get_lead_form_settings`, `update_lead_form_settings`, `import_meta_form_leads`. To do outside the code: add the `leadgen` field to the VentaIQ app's Page webhook subscription in the Meta app dashboard; `leads_retrieval` + `pages_manage_ads` on the token. WS1 swap point: `MetaLeadgenSettingsService.resolveLeadsToken`. WS3 reads `meta_ad_attributions.quality_flags` (`isLowQualityFormLead`). |
| WS3 CAPI + ROAS | todo |
| WS5 security/routing | built on `feat/meta360-ws5` (migration 0328); signature check ships in `log` mode, set `META_WEBHOOK_SIGNATURE_MODE=enforce` after watching `signature_rejected` rows; left for WS1–WS3 owners: `v21.0` in `meta-ads-graph.client.ts`, `meta-lead-forms.service.ts`, own default in `meta-connect.service.ts` |
| WS3 CAPI + ROAS | built on `feat/meta360-ws3` (migration 0322), tsc + specs green; waits for boot test + merge. Notes below |
| WS5 security/routing | todo |
| WS4 ads manager | built on `feat/meta360-c1-ads` (migration 0336; 0337–0339 unused), waits for boot test + merge. Notes below |
| C7 ad AI (ad context in replies, speed to lead, ad lead score, per-ad playbooks) | built on `feat/meta360-c7-adai` (migrations 0350, 0351); tsc + focused jest; not boot-tested. Spec: `meta-360/C7-AD-AI.md`. Ad context on by default, HighIntent CAPI event off by default. |
| WS4 ads manager | after WS1 |
| WS6 catalog/order | built on `feat/meta360-c2-commerce` (migration 0340 `lead_carts`); tsc + focused jest green; not boot-tested, no real Meta call tried. Notes below |
| WS8 social suite | running |
| WS7 app review | package written 2026-11-11: `meta-360/APP-REVIEW.md` (texts, screencasts, data handling, test plan, gap list) + legal pages updated on `feat/meta360-c3-appreview`. Blocking gaps: read_insights, instagram_shopping_tag_products, Human Agent, Instagram Public Content Access. Owner records the videos and submits. |
| WS6 catalog/order | after WS3 |
| WS8 social suite | **built on `feat/meta360-ws8`** (migration 0332): Social Insights tab (Page `read_insights` + IG), Discover tab (read-only hashtag + public account view), IG shop product tags + first comment + feed/reel/story picker in the composer, comments inbox hide/unhide/delete + AI draft + mentions/tags, Human Agent tag on Messenger/IG human replies (24 h–7 d, blocked after), 11 MCP tools + hints. Tokens read through `MetaPageTokenService.getPageToken` (swap to WS1 in `accounts()`). Open: add `mentions` to the app's Instagram webhook fields in the Meta dashboard; try against real Meta accounts; lead to renumber the journal entry at merge. |
| WS7 app review | after WS1–WS3 screens exist |
| C6 Cloud API parity | built on `feat/meta360-c6-cloudapi` (2026-11-11), migration 0347 (0348 / 0349 unused); tsc + focused jest green, not boot-tested, no real Meta send tried. Notes below |
| Meta: unified Login config | superseded by **2478992035963463 "VentaIQ One Click Full"** (23 perms incl. Instagram, Page posts/comments, insights, ads, leads, catalog, WhatsApp; system-user token, never expires). Older: 28183889694617303 "VentaIQ Meta 360 Connect", system-user token, assets Pages/Ad accounts/Catalogs/Pixels/IG, 13 perms (ads_management, ads_read, business_management, catalog_management, leads_retrieval, pages_manage_ads, pages_manage_metadata, pages_messaging, pages_read_engagement, pages_show_list, whatsapp_business_manage_events, whatsapp_business_management, whatsapp_business_messaging). No instagram_* / pages_manage_posts offered for system-user configs → IG + publishing stay on the user-token scope login; new WA numbers stay on ES config 969005062314268. |
| Meta: unified Login config (all permissions) | lead session (browser) |

## WS4 notes (for the merge)
- **Module** `backend/src/modules/meta-ads-manager` (own module, imports MetaAdsModule + AiModule; token from
  `MetaTokenService.get(orgId, 'ads')`, Page token from `get(orgId, { page })`). Web: Ads page → "Ads manager"
  view (`/dashboard/meta-ads?view=manager`); REST under `organizations/:id/meta-ads/manager/*`.
- **Campaign builder**: a draft lives in VentaIQ (`meta_campaign_drafts`); "Send to Meta, paused" creates
  campaign + ad set + creative + ad all PAUSED (a failed step deletes the half-made campaign); "Publish and
  start" switches them on (owner / admin only, logged, undoable). Objectives: `whatsapp` (OUTCOME_LEADS /
  CONVERSATIONS / WHATSAPP, `promoted_object.whatsapp_phone_number`), `instant_form` (ON_AD), `messenger`,
  `instagram_dm` (OUTCOME_ENGAGEMENT / CONVERSATIONS), `catalog` (OUTCOME_SALES, product set, needs a link).
  Budget on the campaign (lowest cost), like the boosts. Audiences reuse Meta Ads → Audiences (seed, lookalike,
  exclusion). Ad text: org text model, operation type `meta_ad_copy`, English.
- **Optimiser**: `meta_ad_recommendations` (pause / raise_budget / refresh_creative), settings in
  `meta_ads_connections.metadata.optimizer` (daily check off, **auto-apply off** by default, max 10 auto changes
  a day), `meta_ad_changes` = change log with undo. Daily run at 09:00 org time; bell notification to owners/admins.
- Ad-set insights and the ad account currency were already synced by WS3; nothing added there.
- Not done / to check: no real Meta call was tried (catalog ads and `whatsapp_phone_number` are the least sure);
  not boot-tested; no mobile screen (web + MCP only); mobile text export not run (same reason as WS3).

## WS3 notes (for the merge)
- **Real time**: `MetaCapiRealtimeService` listens to `meta.capi.signal` (`shared/events/meta-capi.event.ts`,
  raised by lead created, `DomainEventsService.leadStageChanged`, form slip linked to a lead, PI sent /
  accepted, payment, ad attribution saved) and queues ONE delayed `capi-org` job per org and minute on
  the `meta-ads-sync` queue → `MetaCapiService.sendPending` (same builders + dedupe). Only ad leads of
  orgs with CAPI + "Send in real time" on queue anything. The hourly run stays as catch-up.
- **Orders**: every accepted (or fully paid) PI = its own `Purchase` (milestone `purchase:<first PI
  version id>`, value = `grand_total`, currency = PI currency); PI sent = `InitiateCheckout`; payment =
  `AddPaymentInfo` (or `Purchase` per payment, or nothing: `paymentEvent`); lost lead = `Disqualified`
  (lead forms + website only: Business Messaging has no such standard event). A won lead without a PI
  keeps the old once-per-lead Purchase.
- **Channels**: `messenger` / `instagram` (needs `meta_ad_attributions.metadata.messaging`, written from
  now on by `upsertReferralAttribution`; old referral rows have no page-scoped id) and `website`
  (`metadata.web` from the site form and catalog link; only Meta clicks are stored).
- **Token**: `MetaCapiService.resolveCapiToken(orgId, channel)` is the one place a CAPI token is picked
  → WS1 swaps its body for `MetaTokenService.get`.
- **Lead quality**: reads `meta_ad_attributions.metadata.quality { test, duplicate, spam }` (WS2 writes).
- **ROAS**: `get_meta_ads_dashboard` → `revenue` on summary / byCampaign / byAdset / byAd; ad set spend
  is synced from the next hourly sync on (`level = 'adset'`), `metadata.adAccountCurrency` too.
- Migration `0322_meta_capi_realtime` also adds `meta_ad_attributions.metadata` with IF NOT EXISTS (safe
  if WS2 adds the same column). 0323 / 0324 unused.
- Not done: Messenger / Instagram dataset auto-discovery (`POST /{page-id}/dataset`) — the id is typed in
  settings (`messagingDatasetId`); WS1's wizard should fill it. No real Meta send was tried.
- Mobile text export (`node scripts/export-te-messages.mjs`) not committed here: `mobile/assets/i18n/app.json` is one line and every workstream would conflict on it. Run it once after the merges.

## Wave 2 (cloud sessions, started 2026-11-11) — branches off feat/meta-360
| Branch | Work | Migrations |
|---|---|---|
| feat/meta360-c1-ads | WS4 ads manager + optimiser | 0336–0339 |
| feat/meta360-c2-commerce | WS6 catalog + order in chat → PI → payment | 0340–0343 |
| feat/meta360-c3-appreview | WS7 App Review package (meta-360/APP-REVIEW.md) + gap list | — |
| feat/meta360-c4-fixups | integration fixups (quality flags, token swaps, multi-IG, media token, page-token encryption script, mobile i18n) | 0344–0346 |
| feat/meta360-c5-mobile | Flutter parity (connection, lead forms, ROAS, ad source) | — |
| feat/meta360-c6-cloudapi | Cloud API parity with DoubleTick (broadcasts, follow-ups, templates, number health) | 0347–0349 |
| feat/meta360-c7-adai | ad-aware AI replies, speed-to-lead, scoring, per-ad playbooks | 0350–0352 |
| feat/meta360-c8-tests | E2E mocked suite + boot smoke + TESTING.md | — |
| feat/meta360-ws8 (local) | social media suite | 0332–0335 |
Testing lane: one session only (the lead session) merges branches into feat/meta-360, runs tsc/boot-test, then master.

## App Review gaps (from C3, meta-360/APP-REVIEW.md) — must be built before submitting
- Blocking: read_insights (Page insights screen), instagram_shopping_tag_products, Human Agent tag on sends, Instagram Public Content Access read-only hashtag view → all in WS8 (running).
- Narrow texts until built: hide/delete comments (WS8), campaign builder (C1), catalog two-way + currency (C2).
- Compliance: deauthorize + data-deletion callback endpoints; disconnect must revoke/delete Page/IG/WA instance tokens → follow-up task after C4.
- Setup: leadgen webhook field in Meta dashboard; signature mode → enforce after a week of logs; reviewer test user with password login; refresh meta-tech-provider/03-meta-form-texts.md.
## C5 mobile (branch `feat/meta360-c5-mobile`)
- Phone: Meta Ads page (`/meta-ads`, member page `meta-ads` now `app: true`): connection card + reconnect banner (also above every screen for owner/admin), ads summary (spend, leads, orders, ROAS, cost per order) with campaign list, Leads from Meta forms settings (`/meta-ads/lead-forms`; import stays on the web), lead detail "Ad source" card.
- Backend: `GET organizations/:id/meta-ads/leads/:leadId/ad-source` + MCP `get_lead_ad_source` (managers and owners, like the Meta Ads page).
- Text: `frontend/src/i18n/app/mobileMeta.ts`; `mobile/assets/i18n/app.json` re-exported (also brings the WS2/WS3 web keys).
- Social comments inbox was already on the phone (`SocialCommentsScreen`, `/social/comments`); nothing added.
- Not done: no device run; the Facebook sign-in opens the web (`/dashboard/social?tab=settings`).
## C4 fixups after the WS1/WS2/WS3/WS5 merge (`feat/meta360-c4-fixups`)
- **Lead quality → CAPI**: `readAttributionQuality(metadata, quality_flags)` reads the WS2 column first, `metadata.quality`
  stays as the older place. `test` / `internalPhone` send nothing; `duplicate` sends no Lead; `spam` / `noContact` /
  `invalidPhone` send Lead + Disqualified (the last two only while the lead has not been qualified, visited, won or ordered).
  `organic` is ignored.
- **Tokens**: `MetaCapiService.resolveCapiToken` and `MetaLeadgenSettingsService.resolveLeadsToken` ask
  `MetaTokenService.get` first, old sources after it. Click-to-WhatsApp keeps the saved WhatsApp dataset token first (set on
  purpose), then the "Connect Meta" token of that WhatsApp account. Inbound WhatsApp Cloud media: `get(org, { waba })` first,
  the number's saved token as a second try.
- **Several Instagram accounts**: the WS5 merge had already moved sends, comments and insights sync to the instance id. Left
  and fixed here: Instagram settings screen (account picker; an edit goes to the picked account), `get_instagram_insights` /
  insights API take `instanceId` / `instagramAccountId`, account list order is default-first, hashtag / competitor source
  uses the default account. Helper: `instagram/utils/instagram-instance-pick.util.ts`.
- **Page tokens encrypted at rest**: `messenger_instances` / `instagram_instances.page_access_token` go through the
  `encryptedToken` column (new saves encrypted, old plain rows still read). Raw SQL must use `openStoredToken`.
  Old rows: `node dist/src/scripts/encrypt-meta-page-tokens.js` (dry run; `--apply` to change; `--decrypt --apply` to undo) —
  **not run anywhere yet**. Key = `SOCIAL_TOKEN_ENCRYPTION_KEY`, else `JWT_SECRET`: set `SOCIAL_TOKEN_ENCRYPTION_KEY` on prod
  before any JWT secret rotation, or encrypted tokens become unreadable. `META_PAGE_TOKEN_ENCRYPTION=off` keeps new saves
  plain. A code rollback after tokens were encrypted needs the `--decrypt --apply` run first.
- Mobile text export done (`mobile/assets/i18n/app.json`: 74 keys added, none dropped).
## WS6 notes (for the merge)
- **Catalog sync** (`meta-catalog.service.ts`): token from `MetaTokenService.get(orgId, 'catalog')`; a catalog ticked in
  Connect Meta is reused, else one is made in the ad account's business (or the Connect Meta business). Price currency =
  the product's own, else the org's default proforma template currency (no INR default; no currency = left out).
  Switched-off products go as `out of stock`; each CRM category becomes a product set (filter on `product_type`), kept in
  `metadata.catalog.sets`. Sync state still lives on the `meta_ads_connections` row.
- **WhatsApp commerce** (`modules/commerce`, Cloud API numbers only): `WhatsappCommerceService.connect` links the catalog
  to the number's WABA (`/{waba}/product_catalogs`) and sets cart / catalog visibility
  (`/{phone}/whatsapp_commerce_settings`); state in `whatsapp_instances.metadata.commerce`. `send` posts a single-product,
  multi-product (≤30, sections = categories) or catalog message straight to Graph and writes the chat bubble itself
  (it does not go through the outbound queue, so an agent's product card does not pause the AI). Free-form: needs the
  24-hour window.
- **Orders**: the Cloud API `order` message is normalised to a customer text message with `metadata.order`;
  `message-processing.processor` raises `whatsapp.order.received`; `LeadCartsService` saves one `lead_carts` row per order
  message, rewrites the bubble with product names, notifies the lead owner. The AI turn still runs on that message.
- **Cart → PI**: `LeadCartsService.convertToProforma` → `ProformaService.createFromPicks` (draft, CRM catalog rates; an
  order line whose product left the CRM keeps the order's own name and rate). Then the existing flow: generate → approve
  → send (buyer link) → `add_proforma_payment` → WS3 `meta.capi.signal` (InitiateCheckout / Purchase). No new CAPI code.
- **Payment link**: the Razorpay billing module only sells VentaIQ plans (platform keys), so it is not used for client
  payments. The buyer pays against the PI's bank details (PDF + buyer link) and the team records the payment.
- **Chat AI**: tool `send_catalog_products` (AI setting `aiSendCatalogProducts`, default off; offered only when the chat's
  number has the catalog connected). `draft_proforma` is unchanged.
- **MCP**: `get_whatsapp_commerce`, `update_whatsapp_commerce`, `send_catalog_message`, `list_lead_carts`, `get_lead_cart`,
  `create_lead_cart`, `update_lead_cart`, `convert_cart_to_proforma`. `send_product_message` already existed (caption +
  photos on any number) and is left as it is. Tier rows added; `tool-tiers.ts` regenerated.
- **Shop links**: each connected number shows its `wa.me/c/<number>` catalog link (copy button) for posts and bios.
  Instagram product tags stay with WS8 (they use the same catalog id).
- **To do outside the code**: `catalog_management` + `whatsapp_business_management` on the token; the WABA must be allowed
  to hold a catalog (Meta commerce policy check). Mobile app screens not built (web + MCP only).
## C6 notes: WhatsApp Cloud API numbers = full template numbers (for the merge)
- **One sender**: `MetaCloudTemplateSenderService` turns the values every caller already passes for DoubleTick
  (template name, language, body values in order, optional header) into Cloud API components: named or
  numbered body values (from the saved template), header file uploaded once to `/{phone_number_id}/media`
  (link as fallback), copy-code / dynamic-link button values. Used by the outbound queue (follow-ups, ladders,
  IndiaMART welcome, inbox picker, missed-task fallback, social hand-off, lead-form auto-reply) and by the
  broadcast worker (one request per customer, 10 in flight, Meta's wamid is the recipient's message id).
- **Templates**: `WhatsappTemplatesService` (table `whatsapp_templates`, same screens and MCP tools as
  DoubleTick) now also creates / edits / deletes / syncs on Cloud API numbers: categories, IMAGE / VIDEO /
  DOCUMENT header (sample through the Resumable Upload API), quick reply / link / call / copy-code buttons,
  one row per language. Old `list_meta_templates` / `create_meta_template` / `delete_meta_template` stay.
- **Webhooks**: `webhooks/meta-whatsapp` now also takes `message_template_status_update`,
  `message_template_quality_update`, `template_category_update`, `phone_number_quality_update`,
  `phone_number_name_update`, `account_update`, `account_review_update`, `account_alerts`
  (job `process-meta-cloud-account-event`). The Meta app must be subscribed to these fields:
  `MetaCloudHealthService` adds the missing ones on the first health refresh (app token, keeps the callback
  URL); or tick them by hand in the Meta app dashboard → WhatsApp → Configuration.
- **Health**: `whatsapp_instances.health` (quality rating, messaging limit tier, name status, account state,
  last 10 Meta events); Settings → WhatsApp → Health, MCP `get_whatsapp_number_health` /
  `refresh_whatsapp_number_health`; owners + admins get a notification when something gets worse or a
  template is rejected / paused / disabled.
- **Errors**: `classifyMetaCloudError` maps 131047, 131026, 131049, 130472, 131050, 132xxx, rate limits,
  payment and account codes to plain text; non-retryable ones fail the send once (no retries).
- **Token**: every new call asks `MetaTokenService.get(orgId, { waba })` first, the number's saved token second.
- New Cloud API numbers start with follow-ups ON (as DoubleTick). Numbers connected before this stay OFF until
  the owner turns it on (Settings → WhatsApp / AI Orchestration → Follow-ups).
- Not done: AUTHENTICATION (OTP) templates, carousel / flow / limited-time-offer templates, per-recipient button
  values in broadcasts, a daily health cron (health refreshes on webhook, on open when older than 6 h, and on the
  button), mobile text export.
