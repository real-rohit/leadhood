# Creative learning (package M3)

Which creatives bring buyers, and proposals for better ones. Migration `0475_meta_creative_learning`.
Everything that runs by itself or spends money is off by default (`meta_creative_settings`).

## Pieces

| File | What |
|---|---|
| `creative-tags.util.ts` | Tags per ad (format, destination, product, family, hook, hookType, offer, offerType, language, cta), each with a standing: `source` (Meta's creative, the chat referral, the Leadhood draft, a lead-form attribution), `ai` (rule / text model / vision model, `detail` says which) or `person`. `mergeTags`: person never replaced, source beats ai, a model read is not replaced by a rule read. Media and text keys for near-duplicates. |
| `creative-sync.service.ts` | Fills `meta_ad_creatives` from every ad the org knows: Graph `act/ads` + weekly insights with reach / frequency (read-only, via `HttpService`, so the Meta 360 fake Graph API answers it in tests), stored referrals, lead forms, daily insights, campaign drafts. Optional model reads (text: org text model; picture: org photo model, capped per run). |
| `creative-stats.util.ts` | Wilson intervals, cost per outcome with a range, `compareRates` → `not_enough_data` / `leaning_*` / `clearly_*` / `about_the_same`, minimum sample (20 leads, 3 outcomes by default), correlation wording guard (`CAUSAL_WORDS`). |
| `creative-insights.util.ts` | Per creative and per attribute outcomes; one ad alone never decides an attribute. Spend comes from `MetaAdsDashboardService.getDashboard().byAd`; milestones from `funnelCte` (LeadFunnelService); sale value from the S1 sales ledger when present. Leads = the ad's own leads plus M0 person-linked / click-unknown leads. |
| `creative-checks.util.ts` | Tired check (frequency + falling click rate / leads per 1,000 views; without frequency both must fall) and variety per ad set (same media, same text, or same product + format + hook; missing kinds, never one that did worse). |
| `claims-check.util.ts` | Every sentence of a proposed ad: scarcity, ratings / reviews, superlatives / guarantees always removed; prices, stock counts, proof counts and business facts (profile text) kept only when records back them. |
| `creative-proposals.util.ts` | New-creative briefs (families with sales, a lot with a photo, stock if known), refresh (tired), pause (junk-heavy or clearly worse with 0 qualified), variety. Briefs are written from facts by a template; the optional AI copy goes through the same claims check. |
| `creative-learning.service.ts` | Overview, report run (writes report + open proposals only), accept (a person, owner / admin: new / refresh brief → `MetaCampaignBuilderService.createDraft`, a Leadhood draft; edited text is checked again), dismiss, tags, settings. |
| `creative-learning.scheduler.ts` | Weekly job on the org's day and hour, only when `weeklyReport` is on; never under `DISABLE_BACKGROUND_WORKERS`. |

REST: `organizations/:org/meta-ads/creative-learning` (`/`, `creatives/:adId`, `creatives/:adId/tags`, `sync`,
`report`, `report/run`, `proposals`, `proposals/:id/accept|dismiss`, `settings`). Reads owner / admin / manager,
changes owner / admin. MCP: 11 tools in `modules/mcp/mcp-creative-learning.*` (same service and roles; accept and set
tag are a person's decision). Web: `components/meta-ads/CreativeLearningSection.tsx` on the Meta ads page.

## Junk

A lead counts as junk when its attribution carries a quality flag (`invalidPhone`, `test`, `spam`, `noContact`), its
lost reason is `just_browsing`, or its customer type is a vendor / supplier.

## Tests

`creative-learning.util.spec.ts` (pure) and `creative-learning.db.spec.ts` (`CREATIVE_LEARNING_TEST_DATABASE_URL`,
fake Graph API: standings, person tag kept, outcomes, report writes only open proposals, accept makes one draft,
tenant isolation, RLS with a non-superuser role). Dry run: `scripts/meta-creative/dry-run.ts` →
`docs/ai/meta-creative-dry-run-stone-expert.md`.
