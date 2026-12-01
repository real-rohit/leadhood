# Social Media & SEO Automation — Plan

**Status:** S1 (Meta publishing), S2 (AI content engine), W1 (promo websites) and V1 (template videos) implemented, plus a scale/robustness pass — see §13. Later phases are proposals.
**Scope:** Let each organization on VentaIQ run its social media, local/organic SEO, promo website, and promo videos from inside the CRM, with AI doing most of the work and a human approving what goes out.
**See also:** §8 anti-slop design · §9 cost · §10 promo websites · §11 promo videos · §12 revised roadmap.
**Constraint (same as ROADMAP.md):** Business-agnostic. Nothing industry-specific in code; owners configure brand, topics, and channels.

---

## 1. Why this fits VentaIQ

Most of what an AI marketing assistant needs already exists in the CRM, per organization. Today it is used only for 1:1 selling:

| Already in the codebase | Reuse for marketing |
|---|---|
| `business_profiles` (company, industry, description, target audience, tone of voice) | Brand voice and audience for every generated post and page |
| `marketing_materials` (images/videos, tags, embeddings, `send_count`) | Media library to pick from for posts |
| `products`, `categories`, catalogs, public catalog pages (`/catalog/[slug]`) | Product posts, and indexable SEO landing pages |
| `knowledge_sources` (testimonials, case studies, battlecards), past projects, customer reviews | Social proof posts and review-driven content |
| `instagram_instances` / `messenger_instances` (Page + IG account + page token, token refresh queue) | Same Meta connection, extended with publishing scopes |
| `meta_ads` (connection, insights sync, lead attribution) | Paid/organic reporting in one place; boost top posts later |
| Leads, enquiries, chat transcripts, demand vocabulary (`products/demand-vocabulary.query.ts`) | What customers actually ask → topics and SEO keywords |
| AI layer (provider-agnostic, usage logging, caching) | Caption, blog, and meta description generation |
| BullMQ (`core/queue/queue.module.ts`) | Scheduled publishing, metrics sync, SEO audits |
| `business_artifacts` status lifecycle (draft → pending_approval → approved) | Pattern for the post approval flow |

**What makes this different from Buffer or Hootsuite:** content comes from real CRM data (what leads ask, what sells, what customers praise), and results are measured in **leads and revenue** through the existing lead attribution, not just likes.

---

## 2. Target capabilities

### A. Social media management
1. **Connect channels:** Facebook Page and Instagram Business first (we already hold these tokens). Then LinkedIn Company Page and Google Business Profile. X and YouTube later, if customers ask.
2. **AI content calendar:** Generate a 2–4 week calendar from a weekly mix the org sets (e.g. 40% product, 20% social proof, 20% educational, 20% offer/seasonal) and its posting frequency.
3. **Post composer:** Per-channel variants of one idea (caption length, hashtags, CTA, aspect ratio). Media comes from `marketing_materials` or product media; optional AI image generation is a later phase.
4. **Approval workflow:** Draft → pending approval → approved → scheduled → published / failed. Org setting: *auto-publish* vs *always approve*; default is always approve.
5. **Scheduler and publisher:** Queue-driven. Respects the org timezone and best-time windows. Retries with backoff, refreshes tokens, and notifies on failure.
6. **Engagement → CRM:** Comments and DMs on posts already flow into the inbox for IG/Messenger. Add comment ingestion for posts. When a comment shows buying intent ("price?", "DM me"), auto-reply or create a lead, tagged with `source = social_post:<postId>`.
7. **Analytics:** Reach, impressions, engagement, clicks per post, plus **leads and won value per post** through UTM links and the inbox source tag.

### B. SEO
1. **SEO-ready public pages:** Turn the existing public catalog/product pages into indexable pages with clean slugs, title/meta, Open Graph, JSON-LD (`Organization`, `LocalBusiness`, `Product`, `Review`), a sitemap.xml, and robots.txt per org. Custom domain or subdomain per org.
2. **Keyword engine:** Seed keywords from the business profile, product names and categories, the cities leads come from, and the demand vocabulary in chat transcripts. Enrich them with Google Search Console data (queries, impressions, position) after the org connects GSC.
3. **AI blog / landing pages:** Generate articles and FAQ pages for target keywords, grounded in products, testimonials, and past projects so the content is not generic. Same approval flow as posts. Published on the org's VentaIQ microsite. Push to WordPress through its REST API if the org has its own site.
4. **Google Business Profile (local SEO):** Weekly GBP posts. AI-drafted review replies, and requests for reviews over WhatsApp after a deal is won (we already own the channel and the won-stage event). Q&A seeding.
5. **SEO audit job:** A weekly crawl of the org's site or microsite: missing titles/meta, broken links, slow pages (PageSpeed Insights API), and missing schema. It produces a prioritized task list in the existing `tasks` module.
6. **Rank and traffic reporting:** GSC clicks, impressions, and average position over time, alongside leads from organic sources.

### C. Cross-cutting
- **Repurposing:** One blog post becomes 3–5 social posts and a WhatsApp broadcast (existing `broadcasts` module).
- **Marketing dashboard:** One page for social + SEO + Meta Ads, with every number tied back to leads and revenue.
- **MCP:** Expose "create post / schedule / get performance" as MCP tools (the `mcp` module exists), so owners can run it from Claude or another assistant.

---

## 3. Architecture

New backend module `modules/social` (publishing + engagement) and `modules/seo`. They follow the existing module convention: controller / service / processor / dto.

```
Business profile + products + materials + testimonials + chat demand
                │
                ▼
     Content planner (AI)  ──►  social_posts (draft)
                │                     │  approval (owner / manager)
                ▼                     ▼
     SEO keyword engine  ──►  seo_pages (draft) ──► microsite / WordPress
                                      │
              BullMQ: social-publish ─┴─► Meta / LinkedIn / GBP APIs
              BullMQ: social-metrics-sync, seo-gsc-sync, seo-audit
                                      │
                  comments/DMs ──► inbox ──► leads (source = social/organic)
                                      │
                       Marketing dashboard (social + SEO + Meta Ads → revenue)
```

### Proposed tables (Drizzle; generated migrations per `.cursor/rules/drizzle-migrations.mdc`)
- `social_accounts`: org, provider (`facebook|instagram|linkedin|gbp|…`), external id, encrypted token, scopes, status, token expiry. For Meta, link to the existing `instagram_instances` / `messenger_instances` rather than duplicating tokens.
- `content_strategies`: org, content-mix JSON, posting frequency per channel, best-time windows, auto-publish flag, banned topics, hashtag sets.
- `social_posts`: org, idea/pillar, status enum (`draft|pending_approval|approved|scheduled|publishing|published|failed|cancelled`), scheduled_at, created_by (`ai|user`), approved_by, utm_campaign, source refs (product ids, material ids, testimonial id).
- `social_post_targets`: post × account: channel-specific caption, media, external post id, error, published_at.
- `social_post_metrics_daily`: target, date, impressions, reach, engagement, clicks, plus derived leads/won value.
- `seo_sites`: org, domain/subdomain, CMS type (`microsite|wordpress`), GSC property, sitemap settings.
- `seo_keywords`: org, keyword, source (`profile|product|chat|gsc`), intent, volume/position if known, target page.
- `seo_pages`: org, slug, type (`product|category|blog|faq|landing`), title, meta, body, JSON-LD, status (same approval lifecycle), published_at.
- `seo_audit_runs` / `seo_audit_issues`: findings that link to `tasks`.

### Queues (add to `core/queue/queue.module.ts`)
`social-publish`, `social-metrics-sync`, `social-comments-pull`, `content-planner`, `seo-gsc-sync`, `seo-audit`. Every worker respects `DISABLE_BACKGROUND_WORKERS` like the existing ones.

### Frontend (`frontend/src/app/dashboard/marketing/…`)
- **Calendar** (month/week view, drag to reschedule), **Composer** (channel previews), **Approvals** inbox, **Analytics**, **SEO** (keywords, pages, audit issues), and **Settings** (connections + content strategy).
- Reuse Mantine and the existing patterns: React Query services, `usePermissions` for RBAC. Agents can draft; manager and above can approve and publish.

### External APIs and approvals needed
| Integration | API | Notes / lead time |
|---|---|---|
| Facebook Page posts | Graph API `/{page-id}/feed`, `/photos`, `/videos` | Needs `pages_manage_posts`, `pages_read_engagement`. **Meta App Review required.** |
| Instagram publishing | `/{ig-user-id}/media` → `/media_publish` | Needs `instagram_content_publish` (or `instagram_business_content_publish` on IG Login). App Review. Media must be at a public URL (our S3 public bucket works). |
| Insights | Page / IG insights endpoints | `read_insights`, `instagram_manage_insights` |
| LinkedIn Company Page | Posts API (Community Management) | Separate LinkedIn partner approval, which can take weeks; apply early. |
| Google Business Profile | Business Profile APIs (posts, reviews) | Requires Google API access approval. |
| Google Search Console | Search Analytics API | OAuth per org; read-only. |
| PageSpeed Insights | PSI API | API key. |
| WordPress | REST API + application password | Optional, per org. |

Start Meta App Review and the LinkedIn/GBP access applications in **week 1**. They are the critical path, not the code.

---

## 4. Phased delivery

### Phase S1: Meta publishing MVP (≈3–4 weeks)
- `social_accounts` built on the existing IG/Messenger tokens. Request the publishing scopes in the connect flow.
- `social_posts` + targets, a manual composer, approval flow, `social-publish` queue, and failure notifications.
- A basic calendar UI.
- **Exit:** An org schedules an approved post to FB + IG and it publishes on time, with failures retried and reported.

### Phase S2: AI content engine (≈3 weeks)
- `content_strategies` settings. A `content-planner` job generates the next N days of drafts from the business profile, products, materials, testimonials, and recent chat demand.
- Per-channel variants, hashtags, and CTA with UTM links. "Regenerate", "make shorter", and "change tone" actions.
- Log AI cost per org through the existing `aiUsageLogs`.
- **Exit:** An owner opens Approvals on Monday, approves 10 AI drafts in under 5 minutes, and the week is scheduled.

### Phase S3: Engagement + attribution (≈2–3 weeks)
- Pull post comments into the inbox. Comments with buying intent go to the AI reply or a new lead.
- `social-metrics-sync` writes daily metrics. A post performance view shows leads and won value per post.
- The planner learns from the top-performing pillars and times.
- **Exit:** The dashboard shows "posts → conversations → leads → revenue".

### Phase SEO1: SEO foundations (≈3 weeks; can run in parallel with S2)
- Indexable org microsite on the public catalog: slugs, meta, OG, JSON-LD, sitemap, robots, custom domain.
- GSC connect and `seo-gsc-sync`. Keyword engine v1 (profile + products + chat demand + GSC).
- **Exit:** Org pages are indexed; GSC data is visible in VentaIQ.

### Phase SEO2: AI content + audits (≈3 weeks)
- AI blog/FAQ/landing pages through the approval flow, published to the microsite or WordPress. Internal linking to product pages.
- Weekly `seo-audit` writes issues into `tasks`. Auto-repurposing of blog posts into social posts.
- **Exit:** Each org gets a monthly SEO report: pages published, positions, organic leads.

### Phase S4: Local SEO + more channels (≈3 weeks, depending on API approvals)
- Google Business Profile: posts, AI review replies, and review requests over WhatsApp on won deals.
- LinkedIn Company Page publishing.
- Later: AI image/video generation (product photo → branded creative), boosting a top post into a Meta ad, MCP tools.

---

## 5. Guardrails
- **Human in the loop by default.** Auto-publish is opt-in per org, and still blocked for posts mentioning prices or offers unless the org allows it.
- **Brand safety:** Banned-topic list, no invented claims (generation is grounded only in org data), and a duplicate check against the last 90 days of posts.
- **Platform limits:** IG allows 100 API-published posts per 24h per account. Enforce per-account rate limits in the publish queue.
- **Tokens:** Encrypt at rest. Reuse the token-refresh processor pattern (`instagram-token-refresh`). Mark accounts `ERROR` and notify the owner when tokens expire.
- **SEO quality:** No mass thin pages. Cap AI pages per week per org, require approval, and include unique org data (projects, reviews, specs) in each page.
- **Multi-tenant isolation:** Every table carries `organization_id`, and every query is org-scoped, as in the rest of the codebase.
- **Plan gating:** Expose post and page quotas per subscription tier. This is a natural upsell.

---

## 6. Success metrics (per org)
- Hours/week saved on marketing (survey) and % of the calendar filled by approved AI drafts.
- Posts published per week, and the publish failure rate (< 2%).
- Leads and won value attributed to social and organic sources.
- GSC clicks/impressions growth and the number of keywords in the top 10.
- Google review count and average rating trend.

---

## 7. Open decisions
1. Microsite on a VentaIQ subdomain (`{org}.ventaiq.site`) vs. only pushing to the customer's own site. Recommendation: offer both, with the microsite as the default, since most SMB tenants have no maintained website.
2. Build the publishing integrations in-house vs. use an aggregator API (e.g. Ayrshare) for faster channel coverage. Recommendation: build Meta in-house (tokens already exist, and it is the main channel for our users); evaluate an aggregator only for LinkedIn/X/YouTube if partner approvals stall.
3. AI image generation provider and its per-org cost limits.
4. Which roles may approve posts (default: owner/admin/manager).
5. Website hosting: rendered by the existing Next.js app with host-based routing, or a separate sites app (§10).
6. Video: template rendering only at launch, or include generative video as a paid add-on from day one (§11).
7. Whether to buy a Remotion company license or build the video renderer on plain ffmpeg (§11).

---

## 8. Avoiding "AI slop" and every org sounding the same

**The risk is real.** One prompt plus one model across every tenant gives the same hooks, the same emoji, and the same vague benefit phrases for a marble trader and a salon. Platforms and audiences increasingly down-rank this, and Google's spam policies target scaled, low-value content.

**Main principle: quality comes from the inputs and the pipeline, not from the model.** The AI layer is already provider-agnostic (`modules/ai/providers`: OpenAI, Gemini, Claude, self-hosted). Swapping models should change cost and fluency, not whether the content is specific. So the design does not depend on which model an org runs:

1. **Platform-owned marketing model.** Marketing generation uses a model the platform picks and evaluates, not the org's chat-agent setting. One bad per-org choice must not produce bad public content. Higher tiers may choose a model, but only from an evaluated allow-list.
2. **A brand kit per org, learned rather than typed.** The tone dropdown in `business_profiles` is too thin. Build it from:
   - the org's last 30–50 published posts (imported over the Meta connection);
   - how their human agents actually write on WhatsApp, including language mix such as Hinglish;
   - a do/don't phrase list and the brand's colors, logo, and fonts.
   These become the few-shot examples, so each org's examples differ, unlike a global template.
3. **Grounding rule: every post must carry at least one concrete org fact.** Examples: a real project, a product spec or price band, a customer quote from `testimonials`, a local place, a number. A validator rejects drafts with no fact traceable to an org record. This rule removes most of the slop.
4. **Real material first.** The best input is the owner's own photos, videos, and voice notes. Owners can send a voice note and three photos to the VentaIQ WhatsApp number, and the AI turns them into a post, transcribing with the existing STT service (`modules/ai/stt.controller.ts`). WhatsApp is already where these users work.
5. **Format variety.** A library of post formats: customer story, before/after, project walkthrough, myth vs fact, FAQ answer, behind the scenes, product spotlight, offer, team intro. Each format has several hook styles. The planner rotates through them, weighted per org by what performs, and never repeats a format/hook pair within a window.
6. **Deterministic "slop lint" before any human sees a draft.** It rejects or rewrites:
   - stock phrases ("in today's fast-paced world", "elevate", "unlock", "game-changer", "look no further");
   - emoji/hashtag overuse, generic CTAs, and unsupported superlatives.
   The phrase list is configurable and grows from reviewer rejections.
7. **Critic pass.** A second model call scores each draft on specificity, brand fit, and claims supported by org data, and rewrites anything below the threshold. It is cheap because it only runs on drafts.
8. **Similarity checks with pgvector (already used for `marketing_materials.embedding`).** A draft is rejected if it is too close (e.g. cosine > 0.9) to the org's own last 90 days of posts, **or to any other tenant's** posts in the last 30 days. The cross-tenant check is what stops every org sounding the same.
9. **Learning from edits.** Store the diff between an AI draft and what the human approved. Edited and approved posts become new few-shot examples; rejection reasons feed the phrase list. After about a month, drafts sound like that business.
10. **SEO pages get the same treatment, with stricter rules.** A weekly cap per org; each page must contain unique org data (projects, specs, reviews, photos); no city-swapped templates.
11. **An evaluation set for prompt and model changes.** About 20 reference org profiles plus a scoring rubric (specificity, slop-lint hits, cross-org similarity). Any change to a marketing model or prompt must not regress on it, the same way AI reply changes are tested today.

---

## 9. Cost

Cost is tracked with what already exists:
- `ai_usage_logs` records provider, model, tokens, and cost per org and operation. Marketing calls get their own `operation_type` values (`marketing_post_draft`, `marketing_seo_page`, `marketing_image`, `marketing_video`, …).
- `ai-spend-cap.util.ts` already enforces a daily per-org AI spend cap.
- Add a **separate monthly marketing budget**, so marketing generation can never consume the budget for sales replies.

### Unit cost estimates
These are planning ranges only. Re-check current provider prices before setting plan pricing.

| Operation | Rough size | Est. cost per unit |
|---|---|---|
| Social post (idea + 3 channel variants + critic pass) | ~5k input / ~1.5k output tokens, mid-tier model | ~$0.01–0.03 |
| Weekly content plan (14 drafts) | batch call | ~$0.15–0.40 |
| SEO blog/landing page (outline → draft → critic) | ~15k input / ~5k output | ~$0.05–0.20 |
| Comment triage / reply | small | < $0.002 |
| AI-generated image | per image | ~$0.02–0.10 |
| Template video (§11), rendered on our servers | CPU time + storage | ~$0.01–0.05 |
| Generative AI video clip (provider models) | per second of video | **~$0.10–0.50+ per second**, i.e. dollars per clip |
| Avatar/spokesperson video (third party) | per minute | ~$1–5+ per minute (subscription-based) |
| Meta / GSC / LinkedIn / GBP APIs | | Free (approval effort, not money) |

**Example monthly cost for a typical org:** 40 posts, a weekly plan, 4 SEO pages, 10 AI images, 8 template videos ≈ **$2–5**. Text and template video are cheap. **Generative video is the only cost that can grow fast**, so it is credit-gated (below).

### Cost controls
- **Prompt caching** of the brand kit and org facts, which are large and rarely change; the Gemini context cache (`gemini-context-cache.ts`) already exists.
- **Batch APIs** (about 50% cheaper on most providers) for the weekly planner and SEO drafts. Nothing there needs real-time output.
- **Model tiering:** a mid-tier model for drafts and variants; the stronger model only for the critic or SEO pages if evaluations show it helps.
- **Generate on demand:** fill only the next 7–14 days and regenerate only when asked, so no budget goes to drafts nobody approves.
- **Templates before generative:** branded image templates and template videos built from real photos cost almost nothing and look less like AI output.
- **Credits for expensive media.** Each plan includes X image credits and Y video seconds; more is a paid add-on. Show the cost before generating ("this video uses 12 credits").
- **Per-org dashboard:** marketing spend vs leads attributed, so owners see return on investment.

### Pricing to customers (proposal)
- **Base CRM:** a small monthly quota (e.g. 12 posts, 0 SEO pages, template media only).
- **Marketing add-on:** more posts, SEO pages, the website (§10), template videos, and analytics.
- **Credit packs:** generative images and video, and avatar video.

Our cost per org stays in single-digit dollars for everything except generative video, so this can be priced with healthy margin.

---

## 10. Promo websites (AI site builder)

Most SMB tenants have no website or a stale one. A site built from CRM data is the base for SEO (§2B), the landing page for ads and posts, and the place where lead capture and attribution happen.

**What each org gets**
- A one-click site generated from the business profile, products and catalogs, projects, testimonials and reviews, marketing materials, and contact/WhatsApp numbers. The owner reviews it, edits it, and publishes.
- **Pages:** home, products/categories (from the existing catalog), project gallery, reviews, about, contact, blog (SEO pages), plus **campaign landing pages** for an offer, festival sale, or ad.
- **Every CTA leads into the CRM:** WhatsApp click-to-chat with a prefilled message carrying source and UTM, plus forms that create leads directly (the public form route `/f/[id]` already exists). Visits, form fills, and WhatsApp clicks are recorded per page, so a site lead is attributed the same way as a Meta lead.

**How it is built**
- **Block-based JSON page model**, not free-form AI HTML. A page is a list of typed blocks (hero, product grid, gallery, testimonial strip, FAQ, CTA, map) with props. The AI fills blocks with org content; the owner edits blocks in a simple editor. This keeps sites fast, accessible, SEO-correct, and safe, and lets us improve every site by improving a block.
- **No look-alike sites:** 6–10 themes. Brand colors and fonts come from the logo and brand kit, layout varies by format, and real photos are used rather than stock images.
- **Hosting:** Option A is to render from the existing Next.js frontend with middleware host routing (`{org}.ventaiq.site` plus custom domains), using SSG/ISR for speed. Option B is a separate small "sites" app if we want to keep it isolated from the dashboard. Recommendation: **Option B** with a shared component package. Public traffic and SEO bots then never hit the dashboard app, and it scales separately.
- **Custom domains** need automatic TLS (e.g. Caddy on-demand TLS or Cloudflare for SaaS custom hostnames) plus a DNS check flow in Settings.
- **New tables:** `sites` (org, subdomain, custom domain, theme, brand kit ref, status), `site_pages` (slug, type, blocks JSONB, SEO meta, status, published version), `site_events` (page views, CTA clicks; aggregated daily). `seo_pages` from §3 becomes a `site_pages` type.

**Guardrails:** Approval before publish; no invented prices or claims (grounding rule from §8); cookie/consent banner; privacy page; a basic accessibility check on each theme.

---

## 11. Promo videos

Short vertical video (Reels, Shorts, WhatsApp Status) is what reaches people now. Treat it as three tiers, from cheapest and most authentic to most expensive:

**Tier 1: Template videos from real assets (default; near-zero marginal cost)**
- Turn product photos, project photos, prices/offers, and customer reviews into 9:16 or 1:1 videos of 10–30 seconds. Formats: product spotlight, "new arrivals", testimonial card, before/after, offer countdown, catalog flip-through.
- Built as code templates (Remotion, React-based, or ffmpeg filter graphs). The AI picks the template, assets, and text, and writes the script; rendering is deterministic, on-brand, and does not look AI-generated.
- Optional TTS voiceover in the org's language, plus captions. Music from a **licensed** royalty-free library, never arbitrary tracks.
- Render on a `video-render` BullMQ queue on our servers, or a serverless renderer at scale. Output goes to the existing S3 public bucket and is then available in `marketing_materials` for posts, broadcasts, and WhatsApp.
- Licensing: Remotion requires a paid company license for companies above its free-use threshold. Budget for it, or use ffmpeg.

**Tier 2: AI-edited real footage (most authentic; low cost)**
- The owner records raw clips on their phone (site visit, showroom walk, product demo) and sends them through the app or WhatsApp.
- The system transcribes them (existing STT), cuts silences and filler, picks the best 15–45 seconds, reframes to 9:16, burns in captions, and adds a logo intro/outro and CTA.
- Owner footage plus clean editing is the format that performs best for local SMBs, and it cannot be mistaken for generic AI content.

**Tier 3: Generative video (premium; credit-gated)**
- Text/image-to-video models for **B-roll and short effects only**, e.g. animating a product photo or making a 4-second establishing shot. Never as the whole video and never to fake projects or products.
- Optional avatar/spokesperson videos through a third party, but only with the real person's consent if a likeness is used.
- Every use shows its credit cost first, and outputs carry the AI-content labels platforms require (Meta and YouTube have AI-disclosure rules).

**Phasing:** Tier 1 ships with the content engine, because it reuses the planner and assets. Tier 2 follows engagement/attribution. Tier 3 ships last and only as an add-on.

---

## 12. Revised roadmap (supersedes the order in §4)

| Phase | Content | Est. |
|---|---|---|
| **S1** | Meta publishing MVP, approvals, calendar | 3–4 wk |
| **S2** | AI content engine **with anti-slop pipeline (§8)**, brand kit, WhatsApp capture, cost tracking and budget (§9) | 4 wk |
| **W1** | Promo website builder: block model, themes, subdomain hosting, lead CTAs (§10); also SEO foundations (sitemap, schema, GSC) | 4 wk, parallel with S2 |
| **V1** | Template videos (Tier 1) plus branded image templates | 3 wk |
| **S3** | Engagement, comments → leads, attribution across posts, site, and video | 2–3 wk |
| **SEO2** | AI blog/landing pages on the site, audits → tasks, repurposing | 3 wk |
| **V2** | AI-edited real footage (Tier 2) | 3 wk |
| **W2** | Custom domains, campaign landing pages tied to Meta Ads | 2 wk |
| **S4** | Google Business Profile, LinkedIn, generative media credits (Tier 3) | 3 wk+ |

Critical path: Meta App Review, plus the LinkedIn and GBP access applications, all started in week 1.

---

## 13. Implementation status

### S1: Meta publishing MVP (done)
- **Tables** (migration `0166_social_posts`): `social_posts` and `social_post_targets`. Targets point at the existing `messenger_instances` (Facebook Page) and `instagram_instances` rows and reuse their tokens. No separate `social_accounts` table is needed yet.
- **Backend** `modules/social`:
  - `SocialPublisherService`: Graph API calls.
    - Facebook: text, one photo, multi-photo album, video by URL.
    - Instagram: image, reel, carousel. The container id is saved before publish, so a retry never posts twice.
  - `SocialPostsService`: drafts, submit, approval, reject, unschedule, retry, the daily cap per account, and failure notifications.
  - `SocialPublishProcessor`: queue `social-publish`, scans every minute. It claims due posts atomically, retries transient errors at 2 and 10 minutes, and fails posts that were interrupted mid-publish instead of re-posting them.
- **Access:** `manage_marketing` can draft and submit. Only owner/admin approve and change settings. `organizations.settings.social.requireApproval` defaults to true.
- **Frontend:** `/dashboard/social` (nav section `social`) with a calendar, a post list with an approval queue, a composer (media picked from the marketing library, per-account captions, schedule), and settings.
- **Tests:**
  - `social.util.spec.ts`, `social-publisher.service.spec.ts`;
  - `social-posts.db.spec.ts`, which runs only when `SOCIAL_TEST_DATABASE_URL` points at a fully migrated database.
- **Before going live:** the Meta app needs App Review for `pages_manage_posts`, `pages_read_engagement` and `instagram_business_content_publish`. Existing connections must then be reconnected so their tokens carry those permissions. Until then, publishing fails with a clear "reconnect with permission …" error on the post.

### S2: AI content engine (done)
- **Tables** (migration `0167_social_content_engine`):
  - `social_content_profiles`, one per org: strategy, banned phrases, voice examples, monthly budget, auto-plan flag, last run report;
  - new columns on `social_posts`: `format`, `embedding` (vector 3072) and `embedding_model`.
- **Backend** `modules/social/content`:
  - `content-rules.util.ts`: format library (10 business-agnostic formats, each usable only when the org has the data it needs), weighted format rotation, stock-phrase lint plus the org's own banned phrases, the grounding check, trigram and cosine repetition checks, and timezone-aware posting slots.
  - `content-prompt.util.ts`: writer, critic and rewrite prompts and their schemas. Facts carry ids (`B1`, `P1`, `T1`, `C1`, `M1`, `O1`) that drafts must cite.
  - `SocialContentService`: draft pipeline. Writer (high effort) → lint + grounding → critic/rewrite (low effort) → re-check → repetition checks:
    - against the org's own last 90 days (text);
    - against the org's AI drafts (embeddings);
    - against other orgs' AI drafts from the last 30 days, compared only within the same embedding model. Only a yes/no comes out of that comparison.
    Failing drafts are dropped with a reason. The planner saves the rest as `pending_approval` posts with `source = 'ai'`.
  - `SocialContentProcessor`: queue `social-content` for planner runs, plus a Monday 02:30 UTC auto-plan for orgs that enable it.
  - Endpoints under `/social/ai`: `profile` (GET/PATCH), `voice-examples` (add/remove/import from FB/IG), `plan`, `draft`, `rewrite`.
- **Model choice:** this uses the org's own configured provider and keys (the writer at high effort, the critic and rewrites at low effort). A platform-owned model wasn't possible without platform keys, so quality comes from the pipeline instead.
- **Cost:**
  - Calls are logged as `marketing_post_draft`, `marketing_post_critic` and `marketing_post_rewrite`. The per-org monthly budget (default $5) sums those and blocks drafting when it is reached.
  - The existing daily org spend cap still applies.
  - Embeddings are logged under the generic `embedding` type, so they aren't counted against the marketing budget (they are tiny).
- **Learning:** the writer sees, as examples:
  - posts humans wrote or edited that were scheduled or published;
  - imported or pasted voice examples;
  - the last 10 rejection reasons on AI drafts.
  `metadata.aiOriginal` keeps the AI text, so edits are detectable (shown as "AI · edited").
- **Frontend:**
  - an "AI planner" tab: plan my week, budget bar, run report with dropped drafts and reasons, strategy and brand-voice form, voice examples with Facebook/Instagram import;
  - "Write with AI" and Rewrite in the composer. A composer draft that fails a check is still shown, with the warning, because a person reviews it anyway.
- **Tests:**
  - `content-rules.util.spec.ts`;
  - `social-content.db.spec.ts` (9 cases, runs when `SOCIAL_TEST_DATABASE_URL` is set). It covers the full pipeline with a scripted fake model, cross-org repetition, the budget, planner runs and failure reporting.
- **Not in S2:** WhatsApp capture (owner sends a voice note and photos → post) is deferred to S3. It touches the inbound message pipeline and should land with engagement → CRM.

### Scale and robustness pass (done)
- **Publishing:**
  - Each target is claimed atomically, so duplicate or late jobs never double-post.
  - Recovery tells a crashed in-flight target (failed with a "check before retrying" note) from a claimed post whose job never ran (put back on the schedule).
  - The scanner drains all due posts in batches of 100.
  - Worker concurrency is set with `SOCIAL_PUBLISH_CONCURRENCY` (default 10).
- **Repetition checks:** a 256-dimension prefix of the embedding with an HNSW index, plus weekly pruning of old embeddings.
- **Marketing spend:** a Redis running total fed by the `ai.usage.logged` event, re-seeded from the usage logs on a miss.
- **Cheap queries for big orgs:** one EXISTS round trip for "which data kinds exist"; product sampling picks ids first.
- **Multilingual grounding:** a fact's numbers also count as citing it, and names stay in their original script.
- **Services orgs:** prices shown correctly as fixed, per unit or recurring.
- **Missing setup:** an org with no profile gets a readable name; timezone comes from settings.
- **No connected accounts:** planning is refused up front, before any AI spend.
- **Planner concurrency:** set with `SOCIAL_CONTENT_CONCURRENCY` (default 5).

### W1: promo websites (done)
- **Tables** (migration `0168_sites`):
  - `sites`: one per org — subdomain, theme, brand, contact, SEO, status, version;
  - `site_pages`: draft `blocks` plus a `published_blocks` snapshot;
  - `site_daily_stats`: daily counters.
  - Lead source `website` added.
- **Blocks:** 11 typed blocks (hero, text, features, products, gallery, testimonials, projects, faq, stats, cta, contact). The server normalises every write: length caps, http(s)/relative links only, https images only, unknown types dropped, at most 30 blocks per page and 20 pages per site.
- **Generator:** builds home, products/services, about and contact pages from the business profile, catalogue, reviews, case studies and marketing photos.
  - AI writes the copy, using the marketing budget (`marketing_site_copy`) and the stock-phrase check with one retry.
  - Any field still failing, or no budget, or no AI, falls back to template copy, so every org gets a site.
  - The page is called "Services" when most catalogue items are services.
- **Publish** (owner/admin only; needs a WhatsApp number, phone or email):
  - Resolves products, photos, reviews and projects into a snapshot, bumps the version and clears the cache.
  - A nightly job refreshes published snapshots (prices, new photos) without publishing drafts.
- **Public serving:**
  - One Redis-cached payload per site (10 min; "not found" cached 1 min). The API is `GET /public/sites/:sub?path=`.
  - Next renders server-side with 60-second revalidation.
  - `proxy.ts` rewrites `{sub}.<NEXT_PUBLIC_SITES_ROOT_DOMAIN>` to `/site/{sub}`, and redirects the path form to the subdomain when the domain is set.
  - Each site gets its own sitemap.xml and robots.txt, and pages carry title/description/OG/canonical metadata and LocalBusiness plus product JSON-LD.
- **Preview:** a signed, 2-hour HMAC token; `/site-preview/{sub}` renders drafts live, uncached and noindex.
- **Visitors:**
  - Views and WhatsApp/call clicks go into a Redis hash, flushed every 5 minutes to `site_daily_stats` (rename-then-read, so nothing is lost or double counted). Rate-limited per IP.
  - The contact form creates a lead with source `website` through `LeadsService.create`, which de-duplicates by phone and links a chat. It has a honeypot and a limit of 5 per 10 minutes per IP and site.
- **Dashboard** `/dashboard/website` (nav section `website`, `manage_marketing`):
  - Create (theme, AI on/off);
  - Pages (block editor, page SEO, menu/hidden);
  - Design (theme, brand colours, logo);
  - Details (address with availability check, contact, site SEO);
  - Visitors (totals, top pages, website leads);
  - Preview / Publish / Take offline.
- **Env vars:**
  - `NEXT_PUBLIC_SITES_ROOT_DOMAIN` (e.g. `ventaiq.site`; needs wildcard DNS and TLS);
  - `API_INTERNAL_URL` (optional, for server-side fetches);
  - Without them, sites are served at `/site/{sub}` on the app domain.
- **Tests:**
  - `site-blocks.util.spec.ts` (link safety, normalisation, slugs/subdomains, template/AI copy merge);
  - `sites.db.spec.ts` (10 cases on real Postgres + Redis, enabled by `SITES_TEST_DATABASE_URL`): generation with and without AI, publish rules, the cached payload, preview tokens, hidden pages, stats flush, leads (honeypot, dedupe conflict, rate limit), nightly refresh, unpublish.
- **Next:**
  - W2: custom domains with automatic TLS, and campaign landing pages tied to Meta Ads;
  - SEO2: AI blog/FAQ pages on the site.

### V1: template videos (done)
- **Templates:** product spotlight, new arrivals, customer review, offer and photo showcase, in 9:16 (Reels/Status) and 1:1 (feed). They are built only from the org's products, prices, testimonials, marketing photos and brand (the website's colours and logo when it has a site). No AI spend.
- **Rendering:**
  - Chromium (already in the image for PDFs) draws each scene's text card as a transparent PNG. Noto fonts cover Devanagari, Bengali, Tamil, Arabic and more.
  - ffmpeg adds a gentle push-in on photos and crossfades between scenes. Output is H.264, yuv420p, 30 fps, faststart, with a silent AAC track, because some platforms reject video-only uploads.
  - Text stays inside the Reels/Status safe area.
  - About 15–20 seconds to render a 10–13 second video.
- **Reliability:**
  - Photos are checked by size, type and magic bytes; an unusable photo becomes a brand-colour card instead of failing the video.
  - Jobs are claimed atomically (queued → rendering), so a duplicate job never renders twice.
  - Renders stuck for over 20 minutes are marked failed and can be retried.
  - Each org can make up to `VIDEO_DAILY_LIMIT` videos per 24 hours (default 30).
  - Workers render `VIDEO_RENDER_CONCURRENCY` videos at a time (default 1, because rendering is CPU-heavy); scale out by adding workers.
- **Output:** each finished MP4 becomes a `marketing_materials` row (tags `auto-video`, template, aspect), so it can be used in social posts, inbox sends and follow-ups.
- **UI:** Social Media → Videos — pick a template, format and options; see status; play, download, or "Use in a post" (opens the composer with the video attached).
- **Deploy:** the Dockerfile now installs `ffmpeg` and `fonts-noto-core`. Optional: `SITES_ROOT_DOMAIN` (backend), to show the website address on end cards when there's no WhatsApp number.
- **Tests:**
  - `video-plan.util.spec.ts`;
  - `video-renderer.render.spec.ts` — real renders checked with ffprobe; run with `VIDEO_RENDER_TEST=1 NODE_OPTIONS=--experimental-vm-modules`;
  - `videos.db.spec.ts` — every template, missing-data messages, a full job through to the library, and stale recovery; needs `VIDEOS_TEST_DATABASE_URL`.
- **Not yet:**
  - background music (needs a licensed library);
  - AI-edited owner footage (V2);
  - generative clips (credit-gated, phase S4).

### L1/Y1: LinkedIn and YouTube (done, needs platform approval to go fully live)
- **Connect, not paste:** owners and admins click **Connect LinkedIn** / **Connect YouTube** in Social Media → Settings. One VentaIQ OAuth app per platform serves every org (keys in env, see `backend/.env.example`). The sign-in state is single-use (Redis, 10 minutes) and the callback (`/api/social/oauth/{provider}/callback`) needs no JWT.
- **Storage:** `social_accounts` (migration `0174`) holds one row per LinkedIn author (personal profile or company page) or YouTube channel. Tokens are AES-256-GCM encrypted (`SOCIAL_TOKEN_ENCRYPTION_KEY`, falling back to `JWT_SECRET`). Rows from one sign-in share a `grant_key`, so a refresh or expiry updates all of them. Posts target them through `social_post_targets.instance_id`, exactly like Meta accounts, so the scheduler, approvals, retries, daily cap and calendar work unchanged.
- **LinkedIn:**
  - Posts API (`/rest/posts`, versioned by `LINKEDIN_API_VERSION`). Text is escaped for LinkedIn's "little text" format, with hashtags turned into real hashtag links.
  - Photos: Images API (one image, or a multi-image post of up to 9). Videos: multi-part upload with ETags, finalized, then polled until `AVAILABLE`.
  - Upload URNs and the post URN are saved on the target, so a retry never uploads again or posts twice.
  - Self-serve scopes post as the member's profile. With LinkedIn's Community Management API approval, add `w_organization_social r_organization_admin` to `LINKEDIN_SCOPES` and every page the member administers is added on sign-in.
  - LinkedIn sign-ins last about 60 days, and refresh tokens are only for approved partners. A daily sweep warns owners and admins a week before, then marks the account expired.
- **YouTube:**
  - Data API v3 resumable upload. The first line of the text (without hashtags) is the title (cut under 100 characters at a word), the full text is the description, and hashtags become tags. `<` and `>` are stripped because YouTube rejects them.
  - A vertical video up to 3 minutes (the 9:16 templates) appears as a Short. The permalink is `youtu.be/{id}`.
  - The access token refreshes automatically. A revoked or expired refresh token marks the channel expired and the post fails with a reconnect message (no pointless retries).
  - The quota is per VentaIQ Google project and shared by all orgs (10,000 units/day; an upload costs about 1,600). `YOUTUBE_DAILY_UPLOAD_LIMIT` (default 6) is enforced with a Redis counter per Pacific-time day, and released if the upload fails. Ask Google for a quota extension before onboarding many orgs.
  - Uploads stay private until Google audits the API project. Google apps in "Testing" status also expire refresh tokens after 7 days.
- **Rules while composing** (same on server and client): LinkedIn takes text, photos or one video, not a mix, up to 3,000 characters. YouTube takes exactly one video and a title line, with a description up to 5,000 characters. The composer previews the YouTube title.
- **AI planner:** when LinkedIn or YouTube is among the targets, the writer is told to make the first line stand on its own (LinkedIn's "see more" cut) and work as a YouTube title. Drafts without a video are left off YouTube automatically.
- **Errors:** 401 means reconnect (permanent); quota errors are permanent until tomorrow; 429, timeouts and 5xx are retried at 2 and 10 minutes.
- **Tests:**
  - `accounts/oauth-publisher.service.spec.ts` (mocked HTTP): LinkedIn text, multi-image and multi-part video posts, resume after a crash, error classes; YouTube resumable upload, metadata, no double upload, quota errors.
  - `social.util.spec.ts`: channel rules, title building and LinkedIn escaping.
  - `social-posts.db.spec.ts`: channel listing, publishing with token refresh, the shared YouTube limit, expiry → reconnect, the expiry warning sweep, the LinkedIn sign-in round trip (profile + pages, single-use state), cancelled sign-in, and disconnect.
- **To go live:**
  1. Create the LinkedIn app with Sign In with LinkedIn and Share on LinkedIn, and register the redirect URL. Apply for the Community Management API for company pages.
  2. Create the Google Cloud project, enable YouTube Data API v3, and configure the OAuth consent screen and redirect URL. Then apply for OAuth verification (sensitive scope `youtube.upload`), the API audit (public uploads) and a quota extension.

### L1/Y1 follow-up: guided setup in the dashboard (done)
- **Bring your own app:** an org doesn't have to wait for VentaIQ's platform app. In Social Media → Settings, each of LinkedIn and YouTube shows a step-by-step guide to create the org's own LinkedIn app or Google Cloud OAuth client. The guide has links to each console page, the exact redirect URL with a copy button, and which products and scopes to request. The org pastes the Client ID and Secret into the form there.
- **Checked before saving:** the keys are tested against the provider's token endpoint with a dummy code. A wrong client (`invalid_client` / 401) is refused with a clear message, and the secret is stored encrypted (`social_oauth_apps`, migration `0175`).
- **Which app is used:** the org's own app is used when it saved one, otherwise VentaIQ's platform app (env). Each connected account records which app issued it (`social_accounts.client_source`), so refresh and revoke use the same app. Changing or removing the keys marks dependent accounts "expired — reconnect".
- **Per-org benefits:**
  - YouTube: the org's own Google project has its own daily quota (counted per org), approvals and audit.
  - LinkedIn: the org chooses which products its app has — profile posting, and company pages once LinkedIn approves the Community Management API. An app with only the Community Management API works too, because the member is taken from the page roles.
- **Onboarding:** an optional "Social media accounts" setup step links to the guide. It is done once any Facebook, Instagram, LinkedIn or YouTube account is connected. The Social Media page shows a "Get started" card until the first account is connected.
