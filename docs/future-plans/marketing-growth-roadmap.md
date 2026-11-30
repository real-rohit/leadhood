# Marketing growth roadmap: from "posting" to "growing"

Status: plan. Follows the base marketing suite (`social-media-and-seo-automation-plan.md` §13), which is live: scheduled posts with approvals on Facebook/Instagram/LinkedIn/YouTube, an AI planner, template websites and template videos.

## Why

The base suite is correct and reliable, but it feels basic:

- **Websites** share one layout with colour themes.
- **Videos** are photo slides with text cards.
- **Social** writes and schedules posts but never learns what worked.

Generic tools (Canva, Buffer, Wix) already do "make content and post it" better. VentaIQ's edge is that it owns the business's **WhatsApp sales pipeline**: enquiries, quotes, orders, delivery, operations groups and customer chats. Each phase below uses that edge, so marketing is judged and fed by **sales**, not likes.

## Principles

1. **Revenue over vanity.** Every post, Reel, website button and ad is measured by WhatsApp enquiries and sales it started; reach and likes come second.
2. **Owners don't create content; their business does.** Operations, deliveries, customer photos and inbox questions become content automatically, ready to approve.
3. **Their brand, not ours.** Sites and videos take the business's colours, logo, photo style and industry. Nothing should look like "a VentaIQ site".
4. **Grounded and safe.** The AI only states facts the business holds (prices, offers, reviews). Offers have dates. Customer photos need consent.
5. **Licences we own.** No scraped templates. Website templates, video templates, music and fonts must be licensed for use inside a builder, by every customer (MIT/BSD/Apache, CC0, or bought with a builder/redistribution licence).
6. **Each phase ships something an owner can see in a week**, behind approvals, with cost caps.

## Phases at a glance

| Phase | What the owner gets | Builds on | Effort | Running cost |
|---|---|---|---|---|
| **G1 Growth loop** | Tracked WhatsApp links, "which posts brought enquiries and sales", account audit, weekly AI brief, planner that learns | IG insights sync (0190), social posts, leads | 2–3 weeks | Pennies of AI per org per week |
| **G2 Zero-effort content** | Posts drafted from yard/operations groups, deliveries, customer photos, top inbox questions; dated offers | WhatsApp groups, ops forms, inbox, testimonials | 3 weeks | AI per draft (existing budget) |
| **G3 Brand-grade websites** | 8–12 distinct design styles, brand extraction, industry section packs, drag-and-drop editor (Puck), AI art direction | Sites (W1) | 4–6 weeks | None beyond hosting |
| **G4 Motion videos** | Real motion templates, AI voice-over (Hindi/English/Hinglish), captions, music, stock clips, stone room visualizer | Videos (V1), AI product photos | 4–6 weeks | Voice/visualizer per video; render CPU |
| **G5 Local and lead-level marketing** | Google Business Profile posting + review requests, city × product SEO pages, private lead pages and video quotes, architect/partner channel | Sites, leads, broadcasts | 4 weeks | Low |
| **G6 Paid amplification** | CRM segments → Meta custom audiences, boost the posts that sell, ad spend vs sales | Meta Ads connection, G1 attribution | 2–3 weeks | Ad spend is the business's |
| **G7 Existing websites** (G7.1–G7.6 built) | Paste your website link: AI checks it, writes the fixes, applies them where it can (WordPress, Shopify), tracks Google search results, adds tracked WhatsApp enquiries to any site, or imports it into a VentaIQ site | Sites, G1 links, G2.2 questions, Search Console | 4–5 weeks | PageSpeed and Search Console APIs are free; AI per check |
| **G8 Sales-led growth** (G8.1 built) | Offline ads with tracked QR codes and cost per sale; messages triggered by stock to the people who asked; referrals on WhatsApp; WhatsApp Status/Channel posting; a free public website check for VentaIQ itself | G1 links, inbox topics, quotes, stock, G7.1 | 4–5 weeks | Low; WhatsApp messages need opt-in |
| **G9 Blog and SEO** (plan; G9.0 built) | The same blog and SEO engine for **VentaIQ's own website** (ventaiq.si) and for every business's site: a blog on every VentaIQ site, AI drafts from real customer questions and Google searches (approved by the owner), articles that bring WhatsApp enquiries, technical SEO and custom domains, local pages with quality guards, and posting to WordPress/Shopify blogs too | Sites, G2.2 questions, G7.3 connections, G7.4 Search Console, G1 links | 6–8 weeks | AI per draft; custom-domain certificates free (Let's Encrypt) |

The order is deliberate: **G1 first**, because every later phase needs it to prove value ("this Reel brought 3 orders") and to steer the AI.

---

## G1: Growth loop (start now)

### G1.1 Tracked WhatsApp links and attribution
- Every published post target gets a short **ref code** (e.g. `P7K2Q`). The post links to `https://<api>/r/P7K2Q`. That logs the click (channel, post, time; no personal data) and redirects to `wa.me/<number>?text=…` with a prefilled message that ends with the ref (e.g. "Hi, I saw your post about Statuario (ref P7K2Q)").
- The composer adds the link automatically, with an "Add WhatsApp link" toggle per post (on by default). On Instagram, captions can't hold clickable links, so the ref code goes in the "Message us" text and the bio link. The website's WhatsApp buttons get page-level refs too.
- When a first inbound WhatsApp message contains a known ref, the lead is **attributed** to that post/page (stored on the lead and in an attribution table), once, first-touch.
- When the lead is won, its value is counted as **attributed revenue** for that post, format and channel.

### G1.2 Performance view
- A new **Performance** tab in Social Media: per post and per format/topic, it shows reach, saves and shares (from synced Instagram insights; Facebook later via `read_insights`), plus link clicks, WhatsApp enquiries, won deals and revenue.
- Totals per week. "Best times" comes from the business's own results, not generic advice.

### G1.3 Account audit and weekly brief
- **Audit on connect, re-run monthly:** deterministic checks (bio/link/contact present, posting frequency, Reels share, days since a project/review post, unanswered DMs), each with a one-line fix.
- **Weekly brief:** generated every Monday from the numbers above with the org's own AI, with deterministic numbers and AI wording. It covers what worked, what didn't, and the 3 things to do this week. It appears in the app and as an owner notification, and is optionally sent on WhatsApp.

### G1.4 Planner that learns
- Format weights adapt to results: formats that brought enquiries and saves get more slots, within bounds so variety stays.
- The writer gets this business's own top posts as voice and hook examples ("these brought enquiries").
- Posting times move toward the business's best-performing hours.

### G1 implementation status

**G1.1 and G1.2: built** (migration `0196_marketing_growth`).

- **Data model:**
  - `marketing_links`: one per published post target, plus one "site" link per org. It holds the ref code, the destination WhatsApp digits, the prefilled message and a click counter.
  - `marketing_attributions`: first touch, one per lead, unique on `lead_id`. It records the link, channel, post, and `new_lead` vs `returning`.
- **Publishing:** `SocialPostsService.captionWithLink` adds a line at publish time, never at compose time, so approvers see the clean text.
  - Facebook, LinkedIn and YouTube: "Chat with us on WhatsApp: {api}/api/r/{code}".
  - Instagram: "WhatsApp us on +91 … and mention ref {code}", because Instagram captions can't hold clickable links.
  - The line is skipped when it would push the caption over the channel's limit, when the org (Settings switch) or the post (composer switch) turns it off, or when there's no number.
  - A failure never blocks the post.
- **Number used:** the Social Media settings number, else the website's WhatsApp, else the connected default WhatsApp number.
- **Redirect:** public `GET /api/r/{code}` counts the click once per visitor per hour (a hashed IP and user agent kept in Redis; no personal data stored), then sends a 302 to `wa.me/{digits}?text={message} (ref {code})`.
- **Attribution:** `ConversationResolver.resolveAndSaveMessage` calls `MarketingLinksService.attributeFromMessage` for every customer message on WhatsApp, Instagram DM and Messenger, right after Meta ad referrals are saved. It matches "ref ABCDE" (any case, with `:`/`-`/`#`) against this org's codes only. The code alphabet has no 0/O/1/I/L. `MarketingGrowthModule` is standalone so the inbound path doesn't import the social stack.
- **Website:** the public site payload carries the org's site ref, which the WhatsApp buttons append. Live sites pick it up within about 11 minutes (10-minute payload cache plus 60-second page cache).
- **Revenue:** a lead counts as won when its stage kind is `won` or a `customer_purchases` row exists. The amount is `customer_purchases.value`, else `leads.value`.
- **Performance tab** (`GET /social/performance?days=7|30|90`): totals, by platform, by post type (AI format labels, "written by you") and per post. Instagram reach, saves and interactions come from `instagram_media`, matched on the published media id. Website enquiries combine site-ref chats and contact-form leads.
- **Tests:** `growth/marketing-link.util.spec.ts` and `growth/marketing-growth.db.spec.ts` (publish → link → click dedupe → attribution → won → performance; switches; website ref).

**G1.3 and G1.4: built** (migration `0197_social_weekly_briefs`).

- **Account check** (`GET /social/performance/audit`, shown on the Performance tab):
  - Deterministic rules in `growth-audit.util.ts` cover: accounts connected or disconnected, business description, the link number, posting frequency, failed or stuck posts, product photos, AI key, video and customer-story posts, reviews, marketing photos, the website, and Instagram follower trend.
  - Each finding has a "Fix" link. Findings are returned as ids and numbers, and the web app words them in English, Hinglish or Hindi.
  - Score: 100 minus 25 per critical, 10 per warning, 3 per tip.
- **Weekly brief** (`GET/POST /social/performance/brief`, Monday job `weekly-brief` at 03:15 UTC on the `social-content` queue):
  - Numbers are computed in code: this 7 days vs the previous 7, the top post, best platform, best post type, best Instagram hours and the website.
  - The org's AI words them (`marketing_weekly_brief`, low effort, in the planner's language, inside the marketing budget) under "use ONLY these numbers". When the AI is unavailable or over budget, a plain template summary is used instead.
  - One brief per org per week, stored. Owners and admins get a notification.
  - "Refresh" is owner/admin only, at most every 10 minutes. Orgs with no activity get no brief.
- **Planner learns** (`GET /social/performance/learning`, card in the AI planner tab):
  - Each post scores won × 25 + enquiries × 10 + saves + shares + reach/200 (reach capped), over the last 120 days.
  - After 6 measured posts, each post type with at least 2 posts gets a multiplier of 0.6–1.8× on the owner's weight, smoothed. A type the owner switched off stays off.
  - The top 3 posts go to the writer as "posts that brought customers" examples.
  - Best Instagram hours (in the business time zone, at least 8 posts and 2 per hour) are suggested, not applied, so the owner's posting times stay in control.
  - Each planner run records the multipliers it used (`lastRun.learned`).
- **Tests:** `growth/growth-rules.spec.ts` (scoring, bounds, owner-off formats, hours, prompt section, audit rules, template wording, week key) and `growth/marketing-growth.db.spec.ts` (learning query, audit, AI-worded and template briefs, one per week, refresh limits, Monday job skip and notify).

**G1 is complete.**

### G2 implementation status

**G2.1 Dated offers: built** (migration `0198_marketing_offers`).

- **Offers replace the free-text box:** `marketing_offers` holds title, terms exactly as the AI may state them, an optional occasion (e.g. "Diwali"), start, optional end, and active/archived status. Only the owner or an admin creates, edits or stops offers (`/social/offers`). Marketers see them.
- **Old note converted:** an old free-text "Current offers" note becomes one offer with no end date the first time the list opens, and the note is cleared.
- **AI facts:** each live offer is a fact (O1…) with its end date written out ("Valid till 31 Oct"). The last 3 days are flagged so the writer can say "last days". Live means active, started and not yet ended.
- **Never stale:**
  - The planner drops a draft that announces an offer when its scheduled slot falls after the offer ends ("The offer ends before this post would go out").
  - Drafts record `metadata.offerIds`.
  - At publish time, a post whose offer has ended or was stopped fails permanently with a clear message instead of going out.
- **UI:** an Offers card in the AI planner tab (on now / upcoming / ended / stopped, edit, Stop). The free-text box is gone.
- **Also fixed:**
  - The Website → Details SEO title/description inputs read the input event inside a deferred state update, which can crash the page while typing. The offer form had the same bug; it was caught in the browser test and fixed.
  - The Performance "last N days" view is now open-ended, so a lead saved this second (by the database clock) counts.
- **Tests:** `growth/marketing-offers.db.spec.ts` (state rules, fact text, legacy migration, owner-only, date checks, AI facts, planner drop, publish guard). The DB specs now claim only their own org's posts, so parallel test files can't take each other's posts.

**G2.2 Post ideas from customer questions: built** (migration `0199_social_inbox_insights`).

- **Questions picked out:** customer messages from the last 30 days (WhatsApp, Instagram DM, Messenger; newest 4,000; `sender_type = 'customer'`; not internal or deleted). Questions are found in English, Hinglish and Hindi ("?", question words, क्या/कितना…), and greetings are skipped. Media messages' text is read from their JSON.
- **Cleaned before the AI sees them:** phone numbers, emails and links are replaced with `[number]` / `[email]` / `[link]`. Same-wording repeats are counted ("(×3)") instead of sent three times.
- **Grouping:** the org's own AI (`marketing_inbox_questions`, low effort, inside the marketing budget, in the planner language) groups them into at most 6 topics. Each topic has a title, a real example, how many asked (capped to the real total) and a post idea that only says what to explain, never prices.
- **Saved and limited:** results are stored (one per org) so opening the screen spends nothing. Refresh is at most hourly. With fewer than 5 questions the user is told plainly, and on AI failure the last good result stays.
- **UI:** a "What your customers keep asking" card in the AI planner tab. "Write this post" opens the composer with "Write with AI" pre-filled with the idea, so the post is still written from the business's own facts.
- **Tests:** `growth/social-ideas.db.spec.ts` (question detection in 3 languages, scrubbing, JSON media text, repeat counts, org isolation, AI prompt contents, topic validation and caps, hourly limit, too-few message, AI failure keeps last result).

**G2.3 Posts from operations updates: built** (no migration; settings live in `organizations.settings.social.opsDraftForms`).

- **Owner picks the forms:** Social Media → Settings → "Posts from yard updates" lists the org's published operations forms with a switch each. Only this org's forms can be saved.
- **Trigger:** a submission of a switched-on form queues one `ops-draft` job (30 s delay so group-bot photos can finish attaching; one job per submission). The form submit itself is never affected.
- **What the AI may use:** answers become "Label: value" lines. Fields whose label or key looks internal are left out: cost, rate, paid, supplier, vendor, party, vehicle, truck, driver, phone, GST, invoice, bill, bank, UPI, salary, labour, bhav, kimat, and the Hindi words. Phone, assignee, lookup, formula and subform fields are always left out.
- **Photos:** only updates with at least one image become posts. Up to 4 photos are copied into Marketing materials, tagged `from-operations` and **inactive**, so the sales AI never sends yard photos to customers on its own. The post uses these photos, not library picks.
- **Draft:** a "behind the scenes" post citing the update, through the same checks as every AI draft, waiting in "Needs approval" (approvers are notified). At most 3 a day per org; a submission is drafted at most once.
- **Tests:** `growth/social-ops-draft.db.spec.ts` (field filtering, photos only, form switch, no photo, inactive materials, no internal details, once per submission, daily cap, org isolation), plus content and settings tests.

**G2.4 Customer photo and review requests: built** (migration `0200_marketing_review_requests`).

- **Off until the owner switches it on:** Social Media → Settings → "Ask happy customers for a photo and a review", with the delay (1–30 days, default 3), the message ({first_name}, {business}, {product} filled in) and an approved WhatsApp template for closed chat windows.
- **Who is asked:** won deals (the `customer_purchases` snapshot every Won path writes) whose delay has passed, within a 7-day catch-up window, so switching it on doesn't message old customers. One request per deal, and each customer at most once in 90 days. At most 20 per org per hourly sweep.
- **How it's sent:** inside WhatsApp's 24-hour window as a normal message from the business number; outside it with the chosen approved template; with no template those customers are skipped (and shown as skipped). A failed send is recorded, never retried in a loop.
- **Reading the reply:** once the customer has been quiet for 30 minutes (photos often come before the words), the hourly sweep reads what they sent in the first day of replying (within 14 days of the request): words (phone numbers, emails and links removed) and photos (waits up to 2 h for photos still downloading).
- **Consent:** a reply that says yes to sharing ("yes, share", "haan", "sure", हाँ) and has a photo or a sentence becomes a testimonial and a "customer story" draft post using their photos (inactive materials tagged `customer-photo`), first name only. Any "no / don't / mat / नहीं" wins over a yes; "ok", "ji" and "thanks" don't count. Other replies wait under Performance → Customer reviews, where the owner can "Customer agreed: use it" or dismiss.
- **Drafts still need approval** like every AI draft.
- **Tests:** `growth/social-reviews.db.spec.ts` (consent words in 3 languages, reply reading, message filling, who is due, window vs template vs skip, one per customer, quiet period, testimonial + photos + draft, owner use/dismiss, roles, failed sends, org isolation), plus settings merge and template checks.

**G2 is complete.** Next: G3 brand-grade websites.

**Done when:**
1. A test post's WhatsApp link click creates an attributed lead.
2. Marking the lead won shows revenue on that post.
3. The Performance tab shows Instagram metrics next to enquiries.
4. A weekly brief is produced for an org with data, and is skipped for one without.

---

## G2: Zero-effort content
- **From operations:** VentaIQ already reads WhatsApp groups and ops forms. Events such as "new block arrived" (with yard photos), "dispatch to site" and "project completed" become **draft posts** in the approval queue, with photos picked automatically.
- **From customers:** after a delivery or won deal, send a WhatsApp request for an installation photo, a one-line review and consent to publish. The reply becomes a testimonial, a "project done" post and a website portfolio entry.
- **From the inbox:** cluster the last 30 days of customer questions into the top topics. They feed posts and Reels ideas, plus website FAQ/SEO pages (feeds G5).
- **Dated offers:** replace the free-text "Current offers" with offer records (title, terms, start/end, products). The planner announces an offer only while it's live, with a countdown near the end, and never after. Tie offers to a festival and season calendar (Diwali, wedding season, construction season), per industry.

## G3: Brand-grade websites
- **Design library:** 8–12 distinct styles with several variants per section, built from MIT-licensed component kits (e.g. shadcn/ui, Flowbite, Preline) and owned by us. No scraped or single-site-licensed templates.
- **Brand extraction:** palette from the logo, photo treatment from the Instagram grid, font pairing per industry.
- **Industry packs:** each industry gets its own sections. Stone, for example: slab gallery with zoom, finish/size table, applications (flooring/kitchen/facade), project portfolio, quarry/yard story.
- **Editor:** **Puck** (MIT, React) for drag-and-drop editing of our typed blocks on the page itself. This keeps CRM-linked data, SEO and lead capture working.
- **AI art direction:** layout and section order per page, photo crops and focal points. Text stays grounded as today.

### G3 steps

1. **G3.1 Design styles and section layouts:** built (see below).
2. **G3.2 Brand:** colours taken from the logo (server-side, sharp), font pairing and a suggested style per industry, applied when the site is created.
3. **G3.3 Industry packs:** new sections, starting with stone: finish/size table, applications (flooring, kitchen, facade), project portfolio with photos, yard/quarry story. Other industries reuse the same sections with their own defaults.
4. **G3.4 Drag-and-drop editor (Puck):** edit the typed sections on the page itself; same normaliser on save, so links, SEO and lead capture keep working.
5. **G3.5 AI art direction:** the AI picks the style, the section order and the layouts per page, and the photo crops, from the business's own photos and industry. Text stays grounded as today.

### G3 implementation status

**G3.1 Design styles and section layouts: built** (no migration; layouts are stored on the section).

- **10 styles:** classic, modern, bold, elegant, fresh and minimal (unchanged ids, now with their own fonts), plus luxe (dark, gold, Cormorant serif; premium stone), studio (editorial, Space Grotesk, big type), heritage (warm, DM Serif) and industrial (concrete and orange, Oswald capitals). Each sets fonts, colours, corner shapes, button shape, spacing, card shadows and heading case.
- **Fonts:** Google fonts self-hosted through next/font, not preloaded, so a visitor downloads only the two faces their site uses.
- **Section layouts:** hero (side by side, centred, full-screen photo, big headline with wide photo), text (plain, centred), highlights (cards, numbered, lines), products (grid, tall photos, list), gallery (grid, mosaic, swipe strip), reviews (cards, one big quote), numbers (plain, coloured band), call to action (band, split, minimal). Each style has its own default per section, so changing the style restyles the whole site; a layout the owner picks in the editor sticks. Unknown layouts are dropped on save.
- **Photo zoom:** gallery photos open large with previous/next and Escape (a native `<dialog>`; the photos stay server-rendered for speed and SEO).
- **Checked:** the demo stone site in six styles at desktop width and on a phone (no horizontal scroll); fonts load per style; zoom opens.

**G3.2 Brand from the logo and the industry: built** (no migration).

- **Style per industry:** stone, marble, granite, jewellery and interiors get Luxe; factories, construction, steel and tiles get Industrial; sweets, food, crafts and textiles get Heritage; salons, bridal and fashion get Elegant; clinics, farms and schools get Fresh; architects and agencies get Studio; tech gets Modern; anything else gets Classic. The industry is read first, then the description, then the business name.
- **Colours from the logo:** the server reads the logo (64 px thumbnail with sharp) and takes its main colour and a second colour of a clearly different hue. Transparent pixels, white backgrounds and greys are ignored. The main colour is darkened until white button text passes WCAG AA (4.5:1). A black-and-white logo keeps the style's own colours.
- **Where it shows:** a new site starts with the suggested style (marked "Suggested" in the picker) and the logo colours. In Design, "Use colours from my logo" fills in the brand and accent colours from the logo link; nothing is saved until "Save design".
- **Safety:** the logo is fetched over https only, with an 8 s limit, 3 MB cap and no redirects; in production IP addresses and internal host names are refused.
- **Tests:** `sites/site-brand.util.spec.ts` (real images made with sharp: main + second colour, transparent logo, readable button colour, black logo, blank image; styles per industry, description and name), and the generator picks the industry style when none is chosen.

**G3.3 Industry section packs: built** (no migration; sections are stored like any other).

- **Four new sections:** specs table (2–6 named columns, up to 40 rows; blank cells show "Ask us"), "where it is used" (photo cards or photo tiles), project portfolio (name, place, what was done, up to 6 photos each, with zoom; cards or alternating rows), steps/story (numbered steps or a timeline, optional photo each). Photos are picked from the marketing library and resolved at publish; another business's photo never resolves.
- **Packs:** stone (marble, granite, tiles…), manufacturing, food and general, chosen from the industry, description or name. Stone gets the five places stone is used (flooring, kitchen tops, bathrooms, staircases, facades) with library photos matched by name or tag, a "how it works" story (choose, quote, confirm, delivery), and a Stone | Finish | Thickness | Sizes table with one row per product. Manufacturing gets its own table and ordering steps; food and general get ordering steps.
- **Grounded:** the packs only state what is true for any such business; finishes, sizes, projects and photos come from the owner. The table's public note speaks to customers ("Ask us for current stock, sizes and prices").
- **Where:** a new stone site gets the pack on its own; existing sites use **Add sections for my industry** in the page editor (adds only the sections the page doesn't have; nothing is saved until "Save page").
- **Tests:** `sites/site-packs.util.spec.ts` (table cleaning, item and photo validation, pack choice, photo matching, customer-facing note), DB tests for the generated stone pack and for photo resolution across businesses.

**G3.4 Drag-and-drop editing on the page (Puck): built** (no migration).

- **Where:** Website → Pages → a page → **Edit on the page** opens `/dashboard/website/visual?page=…` full screen: sections on the left (grouped Page / From your CRM / Industry sections), the real page in the middle (desktop, tablet and phone widths, zoom, undo/redo), the selected section's fields on the right. Drag sections in, drag them to reorder, duplicate or delete them on the canvas.
- **Same page, same rules:** every section renders with the public site's own renderer and the site's style, fonts and colours. Products, reviews and photos come from `POST /sites/me/pages/:id/render`, which cleans the sections like a save, resolves them and saves nothing; typed text shows at once and the server render catches up about half a second later. **Save page** writes through the same normaliser as the form editor, so links, SEO, lead capture and the publish step are unchanged. Unsaved changes warn before leaving.
- **Library:** `@puckeditor/core` 0.23.0 (MIT), pinned, loaded only on this screen, with its stylesheet build that makes no outside font call. `npm audit` lists `happy-dom` (a Node DOM used by Puck's server-side rich-text helper) as high; this editor runs only in the browser and never uses that path. The patched happy-dom 21.0.4 is too new to pin yet; revisit after early November 2026.
- **Not in the visual editor yet:** picking individual products for a "Picked products" section (the form editor still does it), and the alternating section shading on the canvas (the live page has it).
- **Tests:** DB test for the editor render (cleans input, resolves products, saves nothing, refuses another business's page); browser walkthrough: open, canvas shows the page, edit a heading and the layout, the canvas updates, Save page stores both, drag a new section onto the page.

**G3.5 AI art direction: built** (no migration; photo focus points live in `sites.brand.photoFocus`). **G3 is complete.**

- **Where:** Website → Design → **AI art direction → Suggest a design**. The proposal shows the style and why, and every page's sections in the new order with their layouts. **Apply this design** sets the style at once and saves the section changes as drafts (published with the rest). Blocked while a page has unsaved edits.
- **What the AI decides:** the style (from the 10), the order of each page's sections (banner first, proof such as products, projects and reviews early, call-to-action then contact last), a layout per section, and the banner photo. It never writes or changes text. Op `marketing_site_art`, low effort, inside the marketing budget.
- **Without the AI** (no key, no budget, or it fails): the industry's style, sections as they are, each style's own layouts, and the widest photo in the banner. The proposal says which one it is.
- **Kept honest:** every proposal (and what the browser sends back to apply) is re-checked: each section exactly once, only layouts the section has, no layout made for many items when there are few (a 2-photo gallery stays a grid), only this business's photos.
- **Photo crops:** the server looks at up to 30 photos (upright by EXIF, as a small PNG) and finds each one's subject with sharp's attention detector, probing a tall and a wide crop so square photos work too. The site then crops every photo around its subject (`object-position`). No AI cost.
- **Tests:** `sites/site-art.util.spec.ts` (order, layouts, banner photo, unsafe proposals, focus maths) and a DB test (AI proposal applied: order, layout, style; focus only for this business's photos and real positions; rules when the AI fails). Browser: proposal shown, applied, 7 images on the demo page cropped by their focus, Luxe fonts live.


## G4: Motion videos
- **Engine:** **Revideo** (MIT; programmatic motion in TypeScript), rendered on our workers. Remotion is an alternative but needs a paid company licence at our size.
- **Template packs:** slab reveal with light sweep, before/after installation, price countdown, "new arrival" yard story, review with customer photo, project walkthrough. Each comes in 9:16, 1:1 and 16:9.
- **Sound and voice:** licensed music library (CC0/royalty-free we own), AI voice-over in Hindi/English/Hinglish, burned-in captions.
- **Stock clips:** Pexels/Pixabay APIs as fill when the business has too few clips.
- **Visualizer (stone first):** place the actual slab into kitchen, living-room or facade scenes for "see it in your home" posts and lead quotes.

## G5: Local and lead-level marketing
- **Google Business Profile:** post updates and offers, and request a Google review from every happy customer on WhatsApp. Needs Google's Business Profile API access.
- **Programmatic local SEO:** city × product pages ("Statuario marble in Jaipur") from real stock and prices, plus FAQ pages from G2 inbox topics.
- **Lead pages:** one click in the CRM creates a private page for a lead (shortlisted products, visualizer images, prices, WhatsApp button) and an optional 30-second personalised video quote.
- **Partner channel:** architects/designers get digital catalogues, referral tracking (G1 refs) and automatic "new collection" updates.

## G6: Paid amplification
- CRM segments (e.g. "quoted, not bought", "past buyers") → Meta custom audiences, hashed per Meta rules.
- "Boost what sells": suggest boosting posts with the best enquiries per reach, with a budget cap.
- Report ad spend against attributed enquiries and sales (G1).

## G7: Existing websites — "paste your link" (G7.1–G7.6 built)

Many businesses already have a website (WordPress, Wix, Shopify, a developer-built site). They should not have to switch to get value. They paste the link; VentaIQ checks it against their own business data, writes the fixes, applies them where it safely can, and keeps watching.

### Decision: no general coding agent (Lovable/Bolt-style) for now

Open-source options exist: bolt.diy (MIT; in-browser preview relies on StackBlitz WebContainers, which need a commercial licence for business use; few commits since early 2026), Dyad (Apache 2.0 core, "pro" folder under a fair-source licence; a desktop app, not built to host for many customers), OpenHands (MIT core; a general coding agent). Embedding one would mean every business gets its own generated codebase to host, secure, update and debug: arbitrary AI-written code on our servers, no shared SEO or lead capture, and support we can't scale. The typed-section sites (G3) keep every page fast, safe and connected to the CRM, and the visual editor plus AI art direction cover what owners actually change. Revisit for a narrow use (e.g. one custom section) if owners ask for something the sections can't do.

### Steps

1. **G7.1 Website check.** Paste a URL. A polite crawler (robots.txt respected, same site only, ~50 pages, rate-limited) reads it, plus Google PageSpeed Insights (free API) for speed and Core Web Vitals on phones. Checks, each with a plain-language fix:
   - *Basics:* HTTPS, broken links and redirects, page titles and descriptions (missing, duplicate, too long), one H1, canonical, sitemap and robots.txt, mobile viewport, image size and alt text.
   - *Local:* name, address and phone match the CRM; Google Business Profile linked; map; opening hours.
   - *Structured data:* LocalBusiness, Product and FAQ schema present and valid.
   - *Content vs the business:* products and categories in the CRM with no page; questions customers keep asking (G2.2) that the site never answers; thin pages.
   - *Enquiries:* WhatsApp or call button visible on phones, form works, enquiries tracked.
   Output: a score, the top fixes in order, and an optional side-by-side with 2–3 competitor sites the owner names.
2. **G7.2 Fix pack.** The AI writes the fixes from the business's own data: titles and descriptions per page, alt texts, JSON-LD blocks, FAQ answers for real customer questions, internal-link suggestions. Delivered as copy-paste cards and a "send to my web person" PDF/WhatsApp message.
3. **G7.3 Apply for them, where the site allows.** WordPress (REST API with an Application Password; Yoast/Rank Math SEO fields), Shopify (Admin API: SEO fields, alt texts). Every change shown before/after, approved by the owner, logged with undo. Wix and Squarespace stay copy-paste (their APIs don't cover SEO fields well).
4. **G7.4 Google search results.** Connect Google Search Console (read-only OAuth, which also proves the site is theirs): searches, clicks and positions per page into the weekly brief; alerts on drops; "many people see this page but few click" leads to a new title suggestion.
5. **G7.5 Growth on any site.** One script tag adds the tracked WhatsApp button and enquiry form, so enquiries and sales from their own site show up in VentaIQ (G1). Weekly re-check with alerts (site down, new broken links, a page lost its title).
6. **G7.6 Import into VentaIQ.** For owners who want to switch: the crawler maps their pages, photos and text into VentaIQ sections (with their consent and only for their own site), then G3 art direction styles it.

### G7 implementation status

**G7.1 Website check: built** (migration `0208_website_checks`; new dependency `cheerio` 1.2.0, MIT, adds no audit findings).

- **Where:** Website → **Check a website** (also "Already have a website? Check it for free" on the create screen): `/dashboard/website/check`. Paste a link, optionally up to 3 competitors; about a minute later: a score, findings grouped Fix first / Should fix / Good to fix with a plain how-to-fix and example pages, phone speed, a competitor table, the pages read, and earlier checks.
- **Crawler:** same site only (with or without www), robots.txt obeyed (our group or `*`, longest rule wins), up to 50 pages / 75 s, 3 workers with pauses, PDFs and images skipped, sitemap found from robots.txt (path or full address) or `/sitemap.xml`. Competitors: home page only.
- **Safety:** every connection's IP is checked when it connects (private, loopback, link-local, CGNAT, multicast and reserved ranges refused; no DNS-rebinding gap), redirects followed by hand and re-checked (max 5), only ports 80/443, no credentials in links, 10 s and 2 MB per page. Local test servers only with `WEBSITE_CHECK_ALLOW_PRIVATE=true` outside production. One running check per business, 10 a day; a check stuck over 10 minutes is shown as failed.
- **Checks (34):** reachable, https, robots/noindex, mobile viewport, phone speed (Google PageSpeed Insights, best-effort; `PAGESPEED_API_KEY` optional), titles and descriptions (missing, duplicate, long), H1, thin pages, image alt text, canonical, share image, broken links, sitemap, robots.txt, business structured data, WhatsApp, tap-to-call, map, a way to get in touch — and against the CRM: WhatsApp number shown, PIN code shown, business name on the home page, products with no mention, and what customers keep asking (G2.2 topics) with no answer on the site. Score = 100 − 15 per "fix first", 6 per "should fix", 2 per "good to fix". No AI: free and repeatable.
- **Found in our own G3 sites and fixed:** pages without a banner had no H1 (the first section heading now is one), and every page reused the site description (pages now use their own first paragraph when they have no SEO description).
- **Tests:** `website-check/website-check.util.spec.ts` (private addresses refused, page reading, robots rules, findings against the CRM, ordering and score, PageSpeed parsing); `website-check.db.spec.ts` (a local test site: robots.txt respected, broken page found, relative sitemap found; one check at a time, report saved, daily limit, stale checks failed, other businesses' checks hidden). Browser: the demo's own website checked from the dashboard.
- **Not verified here:** real public websites and PageSpeed — this sandbox has no direct internet. Try on staging with 2–3 real customer sites.

**G7.2 Fix pack: built** (no new migration: a `fix_pack` column added to `0208_website_checks`, which has not reached master yet).

- **Where:** under a finished check, **Write my fixes**. Saved with the check; **Write again** replaces it.
- **What it writes:**
  - **Page titles and search descriptions.** The home page always, plus every page the check flagged (missing, duplicate or long titles; missing or duplicate descriptions; business name missing), up to 15. The AI writes them from the page's own text, with one operation `marketing_site_fixes` under the marketing AI budget. Every draft is checked: titles of 60 characters or less, descriptions of 155 or less, no stock phrases (social plus website clichés such as "one-stop shop"), and the home title must name the business. A rejected draft falls back to a plain template. A title or description the check found no fault with is kept if it says something (a title such as "Home" doesn't), and shows "fine as it is". No two pages end up with the same title or description: the first page keeps a shared description and later pages get their own.
  - **Answers to what customers ask** (the G2.2 questions the site never answers). The AI may only use the business's own facts and must cite their ids; an answer without valid ids becomes a "fill in" note for the owner. FAQ schema covers the answered questions only.
  - **Business info for Google:** LocalBusiness JSON-LD from VentaIQ (name, address, phone, logo, hours, description).
  - **A tracked WhatsApp button** for any website: one link per business (channel `own_website`, a G1 link). Chats from it show in **Social → Performance** as "Your own website".
  - **Photo descriptions** from file names (up to 30; camera names such as IMG_1234 become "describe it yourself").
  - **Product page outlines** for CRM products the site never mentions.
- **Hand-off:** copy buttons on everything; **Download for my web person** (a printable HTML file with every fix and the code to paste); **Share on WhatsApp** (a short summary).
- **Without AI** the pack still works: plain drafts from the page text, and questions are left for the owner.
- **Found and fixed in G7.1 while building this:** page text was read with words of separate blocks glued together ("HomeAbout"), which undercounted words for the thin-page check. Blocks are now separated, and the page excerpt leaves out the menu, header and footer.
- **Tests:** `website-fix.util.spec.ts` (clipping, templates, keeping good text, AI drafts checked, answers must cite facts, alt texts, schema escaping, product outlines); `website-fix.db.spec.ts` (AI pack, cliché fallback, fill-ins, the tracked link reused, other businesses refused, old checks asked to re-run, the pack without AI with distinct descriptions); `marketing-growth.db.spec.ts` (own-website chats counted separately). Browser: the demo site checked, pack written, download and share checked.
- **Not verified here:** AI-written output (no AI provider in this sandbox) and real public websites.

**G7.3 Apply for them: built** (migration `0209_website_connections`; no new dependencies).

- **Where:** under the fix pack, **Make these changes on my website**. The owner or an admin connects the site once (one site per business); then anyone with marketing access can **Show the changes**, and the owner or an admin ticks and approves them (**Make N changes**) and can **Undo** each one.
- **WordPress:** site address, user name and an Application Password (Users → Profile → Application Passwords). The API address is read from the site's own pages, so it works with or without pretty links. The login must be for the same site and able to edit pages.
  - Titles and search descriptions through **Rank Math** (its own `rankmath/v1/updateMeta` route).
  - **Yoast** only when its fields are opened to the API; the screen shows the snippet to add. Without that, or without an SEO plugin, titles stay copy-paste.
  - The home page is changed when WordPress shows a static front page; otherwise it is set in the SEO plugin's settings.
  - Photo descriptions use the media library, on any WordPress site, and only fill **empty** ones.
- **Shopify:** shop address and an Admin API token from a custom app with `write_products`, `write_content` and `write_files` (checked when connecting).
  - Product and collection SEO are written with both fields together, so one is never dropped.
  - Page SEO uses `global.title_tag` / `global.description_tag`, and photo descriptions use `fileUpdate`.
  - The home page stays copy-paste (Online Store → Preferences).
  - API version `2026-07` by default (`SHOPIFY_ADMIN_API_VERSION` to change it).
- **Safety:**
  - Changes go only to a site whose login the owner gave, and only for a check of that same site.
  - Nothing is written before approval. Each change records who made it and when, and what was there before.
  - Undo puts the old text back, but only if nobody changed that field on the site since.
  - Passwords and tokens are AES-GCM encrypted (the same key as social tokens). Every call goes through the same private-network guard as the website check, and API calls never follow redirects, so a password is never sent to another address.
  - A refused login marks the connection "needs reconnecting".
- **What stays copy-paste,** with the reason shown per item: pages the site's admin doesn't have, the home page where noted, Yoast without the snippet, Wix/Squarespace, photos not in the media library. FAQ answers, business info for Google, the WhatsApp button and product pages are also still pasted by hand.
- **Rank Math caveat:** its fields can't be read over the API, so "before" is what the live page shows; undo writes that text back as a fixed title.
- **Tests:** `website-platforms.spec.ts` (page and photo matching, the WordPress API address in both styles, shop addresses); `website-apply.db.spec.ts` (fake WordPress with Rank Math and fake Shopify, on localhost):
  - a wrong login is refused, and the password is stored encrypted;
  - prepare: what changes and what must be pasted, with nothing written before approval;
  - apply and undo, including undo refusing a field changed since;
  - another business can neither apply nor undo, and a check of another site is refused;
  - a revoked password marks the connection broken;
  - Shopify: missing permissions are named, both product SEO fields are sent together, and undo clears an emptied page field.
  - **Browser:** a stand-in WordPress site (Rank Math) checked, fixes written, connected (a wrong password refused first), 7 changes on 3 pages approved and written, and one undone.
- **Also in this step:** master merged again (the branch's migrations renumbered after master's; now `0208`–`0212`), and the crawler and site footer now point at ventaiq.si.
- **Not verified here:** real WordPress and Shopify sites (no internet in this sandbox). Before release, try one test WordPress site with Rank Math, one with Yoast, and a Shopify development store.

**G7.4 Google search results: built** (migration `0210_search_console`; no new dependencies).

- **Where:** Website → **Google search** (`/dashboard/website/search`), also linked from the website check.
- **Connect (owner or admin):**
  - Google sign-in with read-only access (`webmasters.readonly`, plus `openid email` to show which account). The result is shown on the page.
  - Then pick the website from that Google account's Search Console sites. Only verified sites are offered (which proves the site is theirs), with the checked website first.
  - Tokens are encrypted (AES-GCM, the social key). A refused token marks the connection "connect again".
  - Disconnecting gives the access back to Google and deletes the stored numbers.
- **Google app:**
  - **Server:** `SEARCH_CONSOLE_CLIENT_ID` / `_SECRET`, else `GOOGLE_CLIENT_ID` / `_SECRET` or the YouTube keys, in a Google project with the **Search Console API** switched on. Redirect URL: `{API_PUBLIC_URL}/api/search-console/oauth/callback`.
  - **Without server keys:** the Google app the business saved for YouTube is used (the same redirect URL must be added to it).
  - **Before release:** `webmasters.readonly` is a sensitive scope, so Google must verify the app. Until then sign-in shows an "unverified app" warning and works only for test users.
- **Numbers:**
  - **Sync:** daily at 00:40 UTC, plus **Refresh** at most every 10 minutes. It reads clicks, impressions and positions per page and per search, up to two days ago (Google's numbers settle by then): 16 weeks the first time, then the last 10 days again. Kept 400 days.
  - **On the screen:** the last 28 days against the 28 before (clicks, times seen, click rate, average position), a 90-day clicks chart with hover, and the top searches and pages.
  - **Seen but few click:** pages on Google's first page with ≥100 impressions whose click rate is under half the usual rate for their position, sorted by clicks missed.
  - **Almost on page one:** searches at positions 8–20 with ≥30 impressions.
- **Drops:** the site down ≥30% week on week (from 20+ clicks), or a page down ≥40% (from 10+). This shows on the screen and as a notification to owners and admins, once a week.
- **Monday brief:** Google visits, the top search and a fall in clicks now appear in the weekly brief, and a week with only search visits still gets a brief.
- **Better titles:** "Write a better title" on a low-click page reads that page's top searches (live) and the page itself, and the AI writes a title and description for those searches using only what the page says. Drafts are checked like the G7.2 ones.
  - **Plain draft (no AI):** the top search without words a page may not back up ("price", "best", "near me"…), and a good current description is kept.
  - **Apply:** **Make this change on my website** applies it through the G7.3 connection (owner or admin), logged and undoable. Pages the platform can't change say why.
- **Tests:**
  - `search-console.util.spec.ts`: sync range, period comparison, low-click pages, near page one, drops, which sites are offered, brief numbers, plain titles.
  - `search-console.db.spec.ts` (fake Google on localhost): no keys means no connect; the sign-in link works once and tokens are encrypted; only verified sites are offered; sync and numbers; one shared token refresh; a refused refresh marks the connection; the daily job and an alert once a week; suggestions (AI, and the plain fallback); disconnect revokes and forgets.
  - `website-apply.db.spec.ts`: a title applied for one page and undone.
  - `growth-rules.spec.ts`: Google lines in the brief.
  - **Browser:** fake Google sign-in, site chosen, numbers, chart hover, a better title written and applied to the stand-in WordPress site, then undone.
- **Found while testing (not part of G7.4):** a toast fired while a dashboard page first loads never shows; for example, the LinkedIn/YouTube connect result on the Social page. The Google search page shows its sign-in result inline instead.
- **Not verified here:** real Google sign-in and Search Console data (no internet in this sandbox). Before release, test with a Google account that has a verified site, using the server's Google project.

**G7.5 Growth on any site: built** (migration `0211_website_widget`; no new dependencies).

- **Where:** Website → **Button & form for my website** (`/dashboard/website/widget`), also linked from the website check.
- **The script tag:** one line, `<script src="{API}/api/embed/<key>.js" async></script>`.
  - On any website, it adds a floating **WhatsApp button**, through the business's tracked own-website link (G1/G7.2), and a small **enquiry form** (name, phone, what they need).
  - **Owner settings:** the website address, button and form on or off, corner, button text, and English or Hindi.
  - **How it's built:** the settings are built into the script (no second request). It draws inside a shadow DOM, so the site's styles can't break it and it can't break the site. Everything is created with DOM calls and `textContent`, never HTML strings. It loads async after the page and is cached for 5 minutes, so changes show within minutes.
  - **Labelled steps** for WordPress (WPCode), Shopify (theme.liquid), Wix (Custom code), Squarespace (Code injection) and others.
  - **Installed check:** when the script loads on the business's own website, the page shows "On your website" with when and where it was last seen.
  - **Live preview:** the real script on a sample page, sandboxed. Nothing is sent or counted.
- **Enquiries:**
  - Each one becomes a lead with the new source **"Own website"**, with the message and page kept, and is attributed to the own-website link. It counts in **Social → Performance → Your own website**, next to WhatsApp chats from the button, and never in the VentaIQ-site "Website" line.
  - **Accepted only from the business's own website** (the request's Origin must match the saved address).
  - **Spam guards:**
    - a hidden field;
    - sends under 2.5 s after opening;
    - 5 per visitor per 10 minutes;
    - 100 per website per day;
    - a valid phone number.
    Bots get a quiet "ok".
  - Phones already belonging to an agent's lead still reach the team, as with the VentaIQ site's own contact form.
- **Weekly re-check** (on by default; switch on the same page):
  - **When:** Sundays 21:10 UTC (Monday morning in India), on the saved address. It doesn't count toward the owner's 10 checks a day, and these checks are marked "weekly" in the history.
  - **What it reports:** only what got worse since the last check:
    - the site down;
    - new broken pages;
    - pages that lost their title or description;
    - the score down 10 or more;
    - the VentaIQ script gone (when it had been seen).
    Owners and admins get one note listing them.
- **Also:**
  - The website check now notes whether the script is on the home page.
  - The lead source "Own website" is labelled in the lead page and command center. The mobile app shows the raw value until its next release.
- **Tests:**
  - `website-widget.util.spec.ts`: the script is safe with odd button text, has no `innerHTML`, uses Hindi labels, and is spotted by the check; the weekly comparison reports only what got worse.
  - `website-widget.db.spec.ts`:
    - settings start from the checked website;
    - the script for its key, through the tracked link;
    - "installed" counts only on their own site, never from the preview;
    - an enquiry becomes a lead with source and attribution;
    - bots, other sites, floods and a switched-off form are kept out;
    - weekly: only what got worse, once a week, and nothing when switched off.
  - `website-check.db.spec.ts`: a real weekly run outside the daily limit.
  - `marketing-growth.db.spec.ts`: form leads count as "Your own website".
  - **Browser:** settings saved; the preview button and form (nothing created); the script on the stand-in WordPress site, an enquiry sent from a phone-sized window becoming a lead; the owner sees "On your website".
- **Not verified here:** real third-party websites (no internet in this sandbox). Before release, add the tag to a test WordPress and a Shopify development store.

**G7.6 Import into VentaIQ: built** (migration `0212_site_imports`; no new dependencies). **G7 is complete.**

- **Where:** Website → **Import my website** (`/dashboard/website/import`), also on the "create your website" screen.
- **Only the owner's own site, with consent:**
  - **Proof of ownership**, any of:
    - its WordPress or Shopify is connected (G7.3);
    - it is a verified site in their Google Search Console (G7.4);
    - VentaIQ's button has been seen on it (G7.5);
    - a `<meta name="ventaiq-verification">` tag on its home page. The token is per business (an HMAC of the org id), and the screen shows it with copy steps.
  - **Consent:** the owner ticks "This is my business's website, and I have the right to use its text and photos".
  - Only owners and admins can import or undo.
- **What happens:**
  - **Pages:** the website check's crawler reads up to 12 pages (robots.txt kept; privacy, terms, cart, account, login, tag, category, feed and paged lists left out). Each page's own content is read: menus, headers, footers, cookie and newsletter boxes, logos, icons and tiny images are ignored.
  - **Mapping into sections** (the owner's words kept as they are, nothing rewritten):
    - the home page gets a hero (main heading, first paragraph, first photo, WhatsApp button);
    - questions with their answers become an FAQ;
    - short lists become a features section;
    - three or more photos become a gallery;
    - everything else becomes text sections;
    - contact pages get the contact section.
  - **Google text:** each page keeps its old Google title and description.
  - **Photos:** up to 40, downloaded with the same network guard as the website check (JPEG/PNG/WebP, ≤5 MB, files under 12 KB skipped). They go into Marketing Materials **switched off** (tag `website-import`), so the sales AI won't send them by itself.
  - **Contact:** phone and email from the old site fill the site's contact details where empty.
  - **Draft only:** only the VentaIQ site's working copy changes. A page with the same address gets its draft replaced; others are added. The live site changes when the owner publishes. With no VentaIQ site yet, one is generated first (template, no AI).
  - **The report:** each old address and its new one, photos copied and skipped, pages skipped and why, and a note to keep old links working when the domain moves.
- **Next steps from the result:** open the editor, or **Let AI style it** (opens the Design tab with G3.5 art direction; the website page now opens a tab from `?tab=`).
- **Undo:**
  - puts every changed page's draft, the site's Google text and contact details back;
  - removes pages the import added (unless published since), and a site it created (unless published);
  - only the newest import can be undone;
  - the copied photos stay in the library.
- **Also changed:** a gallery now shows the photos picked for it even if they're switched off in Marketing Materials, like hero and section photos already did. "Switched on" governs what the sales AI may send; a gallery with no picks still shows the latest switched-on photos.
- **Tests:**
  - `site-import.util.spec.ts`:
    - a WordPress-style page read without menu, cookie box, logo or icons;
    - lazy-loaded and srcset photos at full size;
    - hero, features, gallery and FAQ, all valid for the site editor;
    - contact pages, skipped pages, distinct addresses.
  - `site-import.db.spec.ts` (fake old website on localhost with real JPEGs):
    - consent and ownership required, and another business's tag refused;
    - a site created when there was none;
    - pages updated or added, photos copied (switched off), contact filled;
    - nothing published;
    - undo keeping what was published since, and undo removing a site the import made.
  - `sites.db.spec.ts`: still passing.
  - **Browser** (the stand-in WordPress site, the demo business with a published site):
    - ownership confirmed through the WordPress connection; import only after consent;
    - 3 pages and 4 photos imported; the home page as hero, list, gallery and FAQ;
    - the live site and its published snapshots unchanged;
    - "Let AI style it" opens the Design tab;
    - Undo left every page byte-for-byte as before.
- **Not verified here:** real websites (no internet in this sandbox). Before release, import a real WordPress site and a Shopify store you own on staging.
- **Local development note (not part of G7.6):** without S3, files are saved under `uploads/<folder>/…` but `/api/media/file/:name` only looks in `uploads/`, so library photos and videos don't show locally. Production uses S3.

**Next:** G7 is done. Remaining from the plan: G4 (skipped for now), G5 and G6.

**Guardrails:** changes only on sites the owner proves are theirs (Search Console or CMS credentials); crawling is polite and capped; only white-hat SEO (no link schemes, no keyword stuffing, no fake reviews); all AI text grounded in the business's own data and approved before it goes live.

## G8: Sales-led growth (G8.1 built)

Ideas that use what only VentaIQ holds (the WhatsApp conversations, the customer list, quotes and stock), chosen from the 31 Oct idea list.

1. **G8.1 Offline ads with QR codes.** Built (below).
2. **G8.2 Stock-triggered messages.** "New Statuario lot" goes only to people who asked about Statuario in the last 90 days (G2.2 topics); "last 3 slabs" goes to those quoted for it. Only to customers who agreed to messages, with opt-out, and with sales tracked per message (G1 links).
3. **G8.3 Referrals on WhatsApp.** Every won customer gets a personal referral link (a G1 link per customer). Enquiries are credited to the referrer, with an optional reward, and asked for after the G2.4 review request.
4. **G8.4 WhatsApp Status and Channel posting.** Approved posts also go to WhatsApp Status or a Channel. First check what the WhatsApp connection allows, and Meta's rules.
5. **G8.5 Free public website check (for VentaIQ's own growth).** G7.1 on ventaiq.si without login: a score and the top problems free, the written fixes after signing up.

### G8 implementation status

**G8.1 Offline ads with QR codes: built** (migration `0242_marketing_campaigns`; no new dependencies, `qrcode.react` was already there).

- **Where:** Social Media → **Offline & QR**.
- **A campaign:** a name and a kind (newspaper ad, hoarding/banner, exhibition stall, vehicle, visiting card, flyer, product tag, shop board, radio/TV, other), what it cost in rupees, dates and notes.
  - Each gets its own G1 tracked link (kind `campaign`, channel `offline`) as a QR code.
  - A scan opens WhatsApp with a message that fits the kind ("Hi Stone Expert, I saw your newspaper ad and would like to know more (ref FKF63)"); the business name comes from the business profile.
  - It needs the business WhatsApp number; without it the campaign isn't created and the screen says why.
- **The QR code:** shown on screen, a 1200 px PNG for print shops, a printable A4 **poster** (business name, QR, "Scan to chat on WhatsApp", the code) and a sheet of **12 stickers** for tags and visiting cards.
- **Numbers:** for each campaign and in total:
  - scans (once per phone an hour, as for all G1 links);
  - enquiries (first WhatsApp message with the code, first touch);
  - sales and revenue (won stage or purchases, as in Performance);
  - cost per enquiry, and rupees back per ₹1 spent.
  - The kind is fixed once created (the QR message uses it); the cost, dates and notes can change. Finished campaigns can be archived (hidden from the totals) and brought back.
- **Who:** anyone with marketing access.
- **Tests:**
  - `marketing-campaigns.util.spec.ts`: the message, cost per enquiry and per sale, return, nothing shown without cost or results, totals.
  - `marketing-campaigns.db.spec.ts`:
    - the tracked link and its message;
    - a scan redirect with the ref;
    - enquiries, sales and revenue counted against cost;
    - another business sees nothing;
    - cost change, archive, input checks, and no WhatsApp number.
  - **Browser:**
    - created a newspaper campaign; the QR, the poster (business name, QR) and the PNG;
    - the scan redirect;
    - two attributed enquiries (one won at ₹1,20,000) showing ₹6,000 per enquiry and ₹10 back per ₹1;
    - edit and archive.
- **Not verified here:** a real phone scanning a printed code and a real WhatsApp message coming in (the attribution path itself is covered by the G1 tests).

**Next: G8.2** (stock-triggered messages), when you're ready.

## G9: Blog and SEO (plan) — for VentaIQ itself and for every business on it

### Why

Small businesses get found on Google through answers to the questions their customers ask ("Statuario vs Makrana marble", "granite thickness for kitchen top", "marble price per sq ft in Jaipur"). VentaIQ already knows those questions (the inbox, G2.2), the searches the site already shows up for (G7.4), and the real products, prices and projects. A blog that writes from that, with the owner approving every post, beats generic AI blog tools. Each article carries a tracked WhatsApp button (G1), so the owner sees which article brought enquiries and sales, not just visits.

### Today (what exists)

- **VentaIQ sites:** pages made of sections; per-page title and description; `sitemap.xml` and `robots.txt`; LocalBusiness and Product structured data; the first heading as H1; tracked WhatsApp buttons.
- **Search and existing sites:** Search Console numbers (G7.4) and website checks (G7.1) for the business's own site; WordPress/Shopify connections (G7.3).
- **Missing:**
  - no blog;
  - no custom domains (sites only at `{subdomain}.<root>` or `/site/{subdomain}`);
  - no rich-text editor;
  - no FAQ, Article or Breadcrumb structured data;
  - no redirects (old URLs from an imported site, G7.6, are lost);
  - Search Console only when the owner connects their own Google account.

### Two tracks, one engine

The blog engine, AI drafting, SEO checks and numbers are built once and used twice:

- **Track A, VentaIQ's own website** (`app.ventaiq.si` today; the apex `ventaiq.si` later). VentaIQ is the first customer of its own blog, which proves the feature and brings sign-ups.
- **Track B, every business's site** (G9.1–G9.7 below).

**Track A steps**

- **G9.0 SEO basics for ventaiq.si: built** (below).
  - **Canonical address:** the app also answers on ventaiq.in, so every public page now names `https://app.ventaiq.si` as its one canonical address.
  - **`robots.txt`:** keeps the dashboard, admin, login, forms, previews and the API out of search.
  - **`sitemap.xml`:** the public pages.
  - **Structured data:** Organization and SoftwareApplication on the home page; FAQPage from the landing FAQ.
- **G9.A1 VentaIQ blog: built** (on the G9.1 engine). `app.ventaiq.si/blog`, `/blog/<slug>` and `/blog/tag/<tag>` show the posts of the org named by `PLATFORM_BLOG_ORG_ID`, with VentaIQ branding, canonical `app.ventaiq.si` addresses and entries in `sitemap.xml`. The VentaIQ team writes them in that org's dashboard, like any business. Plan:
- **G9.A1 VentaIQ blog** at `/blog` on the same engine as G9.1. Posts are written by the VentaIQ team, with AI drafts from VentaIQ's own sales chats and its Search Console. Topics: WhatsApp selling for MSMEs, follow-up scripts, industry guides (stone, tiles, wholesale), and Hindi versions.
- **G9.A2 Pages that get searched: built (features and industries).** `/features` and `/industries` list pages; `/features/{whatsapp-crm, ai-sales-agent, website-builder, offline-qr-tracking}` and `/industries/{stone-and-marble, granite, tiles, manufacturing, wholesale}`, built at deploy time from `frontend/src/lib/marketing-pages.ts`. Each page has a canonical address, WebPage, BreadcrumbList and FAQPage data, a WhatsApp demo button whose message names the page, links to the other pages, and a place in the sitemap and the landing footer. The text only describes what VentaIQ does today. **Not yet:** comparison pages (they need checked facts about the other products), Hindi versions, and a check of the copy by the team.
  Plan:
- **G9.A2 Pages that get searched:**
  - **Feature pages:** WhatsApp CRM, AI follow-ups, website builder, offline QR tracking.
  - **Industry pages:** stone and marble, tiles, granite, manufacturing, wholesale, from the industry packs.
  - **Honest comparison pages.**
  - Each with structured data and a WhatsApp demo button.
- **G9.A3 Free tools: two built.** `/tools/whatsapp-link` (wa.me link and printable QR code with a starting message; Indian numbers get +91) and `/tools/lost-leads-calculator` (enquiries × % with no follow-up × close rate × order value, with the formula shown). Both run in the browser only; each has WebApplication data and a link to the matching feature page; `/tools` lists them, and they are in the sitemap and both footers. **Not yet:** the public website check (it needs a crawler that strangers can call, so it needs rate limits and abuse protection first), and nothing is gated behind sign-up.
  Plan:
- **G9.A3 Free tools** (they rank and bring sign-ups):
  - a website check (G8.5);
  - a WhatsApp link and QR generator;
  - a "how many leads am I losing" calculator.
  - No login to use them; signing up gets the full result.
- **G9.A4 Showcase:** an opt-in gallery of businesses' VentaIQ sites, each with a "Website by VentaIQ" link back (a fair backlink the owner agrees to).
- **G9.A5 Measuring:** Search Console for ventaiq.si, plus sign-ups per article and tool (tracked like G1 links).

**Track B steps (every business's site)**

1. **G9.1 Blog on every VentaIQ site — built** (Website → Blog). What was built:
   - `site_posts` table (migration 0243); drafts, publish now, schedule, unpublish, delete.
   - TipTap editor (headings, bold, italic, links, lists, quotes, library photos, undo). The server cleans the HTML again with an allow-list (sanitize-html 2.18).
   - Per post: address, summary, cover, tags, author, Google title and description with a preview.
   - Public `/blog`, `/blog/<slug>`, `/blog/tag/<tag>` (tag pages are noindex). Each post has BlogPosting and BreadcrumbList data, the cover as the share image, related posts and a tracked WhatsApp button (link kind `blog`). "Blog" appears in the site menu when a post is live.
   - The site sitemap includes the posts; scheduled posts appear when their time comes (no job needed).
   - The list shows views, WhatsApp clicks and enquiries per post.
   - **Not yet:** paging on `/blog`, RSS, product cards or FAQ blocks inside posts, and automatic links to the products a post mentions.
   Plan:
   - **Posts** (new `site_posts` table): title, address (slug), summary, cover photo (marketing library), body, tags, author (the business or a named person), and status (draft, scheduled, published, unpublished). Each has its own Google title and description, plus published and updated dates.
   - **Editor:** TipTap core (MIT; no paid extensions) for headings, lists, links, quotes and photos. Product cards and FAQ blocks can be inserted from the CRM. The body is stored as JSON and turned into clean HTML on the server (sanitised).
   - **Public pages:** `/blog` (paged), `/blog/<slug>`, `/blog/tag/<tag>`, plus an RSS feed.
   - **On each post:**
     - BlogPosting and BreadcrumbList structured data;
     - a share image (cover);
     - related posts;
     - links to the products it mentions;
     - a WhatsApp button with its own tracked link, so enquiries per article show in Performance.
   - **Search engines:** the sitemap includes posts (with updated dates); scheduled posts publish themselves.
2. **G9.2 AI drafts from what customers ask and search — built** (Website → Blog → "Ideas for your next post"). What was built:
   - **Ideas, ranked:** Search Console searches on page two (position 8–20, 30+ views), then the G2.2 inbox topics, the season (Diwali, weddings, building season, monsoon, year end, per industry pack), products no post covers, and evergreen topics of the industry pack. Ideas a post already covers, and near-repeats, are dropped by word overlap (not embeddings: cheaper, and enough at this size).
   - **Brief → draft:** the owner picks an idea or types a topic, chooses English, Hindi or Hinglish, gets a brief (target search, reader, angle, editable sections), adds an optional tip from their own work, and gets a draft saved as a draft post with a matching library photo as the cover.
   - **Grounding:** every number in a paragraph must appear in a CRM fact the paragraph cites, else the paragraph becomes a `[Fill in: check and correct — …]` line. Stock phrases (and the org's banned phrases) also become fill-in lines. The AI's own "the owner should add…" notes and the missing experience tip are fill-in lines too. **Publishing is refused while any fill-in line is left.**
   - **Cap:** 2 AI drafts per 7 days per business (hand-written posts unlimited); one draft at a time per business. Costs count toward the marketing AI budget (`marketing_blog_brief`, `marketing_blog_draft`).
   - The editor shows what the draft was written for, which CRM facts it used, and how many fill-in lines are left (live while typing).
   - **Not yet:** the idea reasons ("Asked 7 times…") are English only; ideas from the planner calendar (G2.1 offers) are not used yet.
   Plan:
   - **Topic ideas, ranked:**
     - top inbox questions (G2.2);
     - Search Console searches the site is almost on page one for (G7.4);
     - products with no page;
     - the Indian calendar (Diwali, wedding and building seasons);
     - the industry pack (G3.3).
   - **Duplicates avoided:** each idea is checked against existing posts (embeddings) so two posts don't compete for the same search.
   - **Brief, then draft:** the owner picks a topic, then sees a short brief (the search it targets, who it's for, an outline), then a draft in English, Hindi or Hinglish.
   - **Grounding, as in G7.2:**
     - prices, sizes and claims come only from the CRM, cited per fact;
     - anything else is a "fill in" placeholder;
     - stock phrases are blocked;
     - real photos come from the library.
   - **Nothing publishes without the owner's approval**, and AI drafts are capped per week (helpful-content guidance: fewer, better posts).
   - **Experience:** a slot for the owner's own experience ("a tip from our yard") and an author box, because first-hand experience is what Google rewards.
3. **G9.3 Publishing and spreading — built** (Website → Blog). What was built:
   - **Blog calendar:** 8 weeks (2 back, 6 ahead, Monday weeks in IST) with the posts that went out, are scheduled, or are planned. A posts-a-week target (off, 1, 2 or 3; default 1, kept in the org's settings) marks weeks ahead that still need a post. Drafts get a "Planned for" day (`site_posts.planned_for`); planning never publishes.
   - **Share:** "Make a social post" turns a published post into a social post draft (title, summary, link, cover photo) and opens it in the existing composer, where the tracked WhatsApp line is added as usual; shares are recorded on the post (`site_posts.shared`). "Copy for WhatsApp" copies the title, summary and link for a chat, group or Status.
   - **Refresh:** a post is marked "Needs a refresh" when its Google clicks fell by 40%+ over 28 days (from at least 10, Search Console), when a product named in it was changed after the post was last edited, or when it hasn't been updated for 12 months. Editing the post, or "It's up to date", clears what came before.
   - **Not yet:** posting to WhatsApp Status/Channel (G8.4) and messages to interested customers (G8.2) — those features don't exist yet; product matching needs the product's full name in the post.
   Plan:
   - **Calendar:** a content calendar (1–2 posts a week by default) alongside the social calendar.
   - **Share:** one click turns a post into social posts (the existing composer), a WhatsApp Status/Channel post (G8.4), and a message to opted-in customers interested in that topic (G8.2).
   - **Refresh:** "Refresh this post" when Search Console shows its clicks falling, or prices or stock change.
4. **G9.4 Technical SEO for VentaIQ sites — redirects and structured data built; custom domains wait for the hosting decision.** What was built:
   - **Redirects** (Website → Redirects; `site_redirects`, migration 0244): old address → new page, 301. A site import (G7.6) adds one for each old page that moved; the owner adds more. Redirects are only followed when no page matches, chains are followed, loops and live pages are refused, only paths on the site (no outside URLs).
   - **Not-found log** (`site_not_found`): addresses visitors asked for that don't exist, with a suggested page ("Redirect to /kitchen-tops") and Ignore. Scanner paths (wp-login.php, .env…) are not logged; at most 300 addresses per site and 200 writes an hour; an address counts at most once per 5 seconds (Next renders a missing page twice).
   - **Structured data:** BreadcrumbList on every page, FAQPage from FAQ sections, Product offers with the price only when the page shows one clear price (unit kept as `unitText`), `hasMap` on LocalBusiness.
   - **Not yet:** custom domains, `hreflang`, social profiles in LocalBusiness (the site has no field for them), stock in Product data (not in the public data), WebP/Core Web Vitals budget, IndexNow.
   Plan:
   - **Custom domains:**
     - the owner's own domain (DNS check, free Let's Encrypt certificate);
     - the VentaIQ address redirects to it, with the canonical tag on the custom domain.
     - The biggest single SEO gain, and needed for trust. Needs a hosting decision (below).
   - **Redirects:**
     - old addresses → new ones (filled in automatically from a G7.6 import);
     - a 404 log with "redirect this" suggestions.
   - **Structured data:**
     - FAQPage from FAQ sections;
     - Product with price and stock from the CRM (only when shown);
     - BreadcrumbList;
     - richer LocalBusiness (hours, map, social profiles).
   - **Canonical tags and languages:**
     - a canonical tag on every page;
     - `hreflang` when a page exists in English and Hindi;
     - `noindex` on thin pages until they have enough content.
   - **Speed:** images in WebP at the right sizes and lazy-loaded, with a Core Web Vitals budget checked by the website check (G7.1) on every publish.
   - **Telling search engines:** IndexNow pings (Bing, Yandex) on publish. Google picks changes up from the sitemap; submitting it through Search Console needs the write scope (optional).
5. **G9.5 Local pages, with quality guards — built** (Website → Local pages; migration 0245). What was built:
   - **Cities served:** the owner lists them (up to 30; kept in the org's settings). Each shows the enquiries and buyers from that city, from the city on the lead or the place the AI noted in the chat.
   - **Pages:** a page per city, about one product ("Statuario Marble in Jaipur", at `/in/jaipur/statuario-marble`) or the business ("Stone Expert in Jaipur", `/in/jaipur`), only for listed cities. The owner writes about the city, their work there, delivery, and the questions people there ask. The page adds the product's real price and photo, and the number of buyers in that city (never names). It has its own tracked WhatsApp button (link kind `local`), Service, FAQPage and BreadcrumbList data, an "Areas we serve" list at `/in`, and a menu entry.
   - **Guards:** a person publishes every page ("Approve and publish"); at most 4 new pages a month. A live page goes into Google and the sitemap only when it has 80+ of the owner's own words, something local (a buyer from that city in the CRM, or 20+ words about local work, or two answered local questions), and isn't a copy of another local page with the city swapped (60%+ shared words, city names ignored). Otherwise it is served with `noindex, follow`, and the screen says what's missing.
   - **Not yet:** the checks count words and compare pages but can't judge meaning, so the owner's approval is the real guard; no AI help writing local pages (on purpose); real stock per city doesn't exist in the CRM.
   Plan:
   - **What:** "Statuario marble in Jaipur"-type pages, but only for cities the business serves (set by the owner).
   - **Real content only:** each page shows real stock and prices, projects or deliveries in that city, and local questions.
   - **Thin pages stay out of Google:** pages under a uniqueness threshold stay `noindex` (no doorway pages).
   - **Limits:** at most N per month, owner-approved.
6. **G9.6 SEO numbers for every site — built; the platform part is off until VentaIQ's Search Console is set up.** What was built:
   - **Searches per page:** every Search Console sync now also stores which searches each page is shown for (`search_console_stats` kind `pq`, key "search⇥page"). The three Google reads finish together before a failure is reported.
   - **VentaIQ's own Search Console** (`PLATFORM_SEARCH_CONSOLE_PROPERTY`, `PLATFORM_SEARCH_CONSOLE_REFRESH_TOKEN`, `SITES_ROOT_DOMAIN`): the daily job reads the whole sites root domain once, splits it by subdomain and gives each VentaIQ site its pages, searches and page+search rows. Businesses with their own connected Search Console keep their own numbers. Their Google search screen shows these numbers with a note (title suggestions still need their own connection).
   - **Per post** (Website → Blog): Google clicks and sales in the list; in the editor, clicks, times shown, average position and the top searches over 28 days.
   - **Suggestions:** "Posts compete" when Google shows two of the business's posts for one search (each at least 10 times and the second at least a fifth of the first), with a pointer to Redirects; "Write about" searches the site is on page two for that no post covers. "Refresh" is G9.3.
   - **Not yet:** topics competitors cover (the website check only reads competitors' home pages); search totals from VentaIQ's property miss the searches Google keeps private.
   Plan:
   - **VentaIQ sites:** verify the sites' root domain once in VentaIQ's own Search Console and read each site's numbers by address prefix. The owner gets impressions, clicks and positions per page and post without connecting Google. Custom domains still need the owner's own Search Console (G7.4).
   - **Per post:** searches, clicks, WhatsApp enquiries and sales.
   - **Suggestions:**
     - "refresh", "write about this search";
     - "merge these two posts" (they compete for the same search);
     - topics competitors cover that you don't (from G7.1 competitor pages).
7. **G9.7 Blogs on WordPress and Shopify sites too — built.** In the blog editor, "Your own website" (shown when a G7.3 connection exists) saves the post as a **draft** on the business's own site: WordPress `wp/v2/posts` with `status: draft`; Shopify `articleCreate` with `isPublished: false` in the shop's first blog (title, body, summary, author, tags, cover image). The text ends with the post's tracked WhatsApp link (made then if the post was never published on VentaIQ), so enquiries from that site count for the post. Posts with "Fill in" lines left are refused. Each send is remembered on the post (`shared`, kind `wordpress`/`shopify`) with a link to open the draft in WordPress or Shopify admin. Sending never publishes, on either site. **Not yet:** the WordPress cover isn't uploaded as a featured image (it would need the media upload permission); the cover is set on Shopify articles only. Plan: For businesses keeping their own site: the same drafts, sent through the G7.3 connection as a **draft** post (WordPress `wp/v2/posts`, Shopify `articleCreate`). The owner publishes there; the article's WhatsApp button uses a tracked link.

### Order and effort

G9.0 (done) → **G9.1 blog engine, used by both tracks** (2 weeks; VentaIQ's own blog G9.A1 then needs only its pages and branding, 2–3 days) → G9.2 AI drafts (1–1.5 weeks) → G9.A2 feature/industry pages and G9.A3 free tools (1 week) → G9.4 custom domains and redirects (1.5–2 weeks, plus the hosting decision) → G9.3 (1 week) → G9.6 (1 week) → G9.5 (1 week) → G9.7 (3–4 days). G9.1 with G9.A1, then G9.2, are useful on their own and can go live first.

### Decisions needed

1. **Custom domains: where certificates are issued.** The current host (Coolify/Traefik can issue Let's Encrypt certificates per domain) or a service like Cloudflare for SaaS (paid per domain, simpler at scale).
2. **Editor.** TipTap core (MIT), recommended, or writing posts as sections in the existing Puck editor (no new dependency, weaker for long text).
3. **AI drafts per week.** Default cap (suggest 2 per business) and whether drafts can ever auto-publish (suggest never).
4. **Platform Search Console (G9.6).** OK to verify the VentaIQ sites root domain in VentaIQ's Google account and show each business its own numbers?

### Guardrails

- **White-hat only:** no keyword stuffing, no link schemes, no mass-produced pages.
- **Every AI post is grounded in the business's facts and approved by a person.** Local pages need real local content, or they stay out of Google.

## G10: Advanced blog (plan)

SEO panel at Yoast/Rank Math level, AI writing assistant in the editor, images end to end
(including WordPress featured image and media library), live and shareable preview, full SEO
fields on WordPress/Shopify sends. See [blog-advanced-plan.md](blog-advanced-plan.md).
Built (G10.1–G10.7), except the content score against Google's top results.

## G11: An editor anyone can use, and publishing everywhere (plan)

A clean writing canvas with one side panel and a simple mode; selection tools and link
suggestions (own pages, older posts, sources, broken links); one publish flow for the VentaIQ
site, the company website, Wix/Webflow/Ghost/Blogger, Medium import and LinkedIn, with one main
address so Google sees no copies; the blog on the company's own domain. See
[blog-editor-publishing-plan.md](blog-editor-publishing-plan.md).

## G12: Found in AI answers — AEO, GEO, LLMO (built)

More and more customers ask ChatGPT, Gemini, Perplexity, Copilot, Claude or Google's AI
Overviews instead of clicking a list of links. Each name stands for one part of the job:
- **AEO (answer engine optimization):** be the direct answer to a question (featured snippets,
  voice assistants, AI Overviews).
- **GEO (generative engine optimization):** be found and cited inside an AI-written answer.
- **LLMO / AIO (large-language-model / AI optimization):** let AI engines read the site and
  understand the business correctly.
- **VSO (voice search optimization):** answers short enough to be read aloud.

The work is the same: let AI engines read the site, write posts they can quote, show where the
business is mentioned, and count the visits and enquiries they send.

**What the research says (checked November 2026):**
- AI companies run separate bots for search, training and live fetches. Blocking a search bot
  (OAI-SearchBot, Claude-SearchBot, PerplexityBot) drops the site from those answers. Blocking a
  training bot (GPTBot, ClaudeBot, Google-Extended) does not.
- Google's AI Overviews and AI Mode come from the normal Googlebot index; most of what they cite
  also ranks in Google's top 20. Copilot and ChatGPT search lean on Bing, so IndexNow (G11.4)
  helps there.
- Cited pages put the answer first. About 44% of ChatGPT's citations come from the first 30% of a
  page, and answer blocks of 40–60 words are lifted whole.
- Facts, figures and named sources raise visibility in AI answers by up to 40% (the Princeton
  GEO study). Lists and tables are quoted as they are.
- AI answers favour recent pages: most cited pages were updated within a year.
- Third-party mentions (Reddit, YouTube, directories, reviews, press) weigh heavily, and
  ChatGPT and Perplexity cite very different sites (about 11% overlap).

### G12.1 The site can be read by AI engines (built)
- **robots.txt names the AI crawlers** (`frontend/src/lib/ai-crawlers.ts`, on every VentaIQ
  site and on VentaIQ's own host).
  - **Always let in:** search bots and user fetchers (OAI-SearchBot, Claude-SearchBot,
    PerplexityBot, Applebot, Amzn-SearchBot, DuckAssistBot, MistralAI-Index, meta-webindexer,
    YouBot, ChatGPT-User, Claude-User, Perplexity-User and others).
  - **The owner's choice:** training bots (GPTBot, ClaudeBot, Google-Extended,
    Applebot-Extended, meta-externalagent, CCBot, MistralAI-Training, Amazonbot). Set under
    Website → Details → "Let AI companies train their models on this website", stored as
    `sites.seo.aiTraining` (allow, the default, or block).
  - Googlebot and Bingbot stay in under `User-agent: *`.
- **llms.txt** (llmstxt.org) at `/llms.txt` on every site, built from the site's own data
  (`site-ai.util.ts`, `GET public/sites/:sub/ai`):
  - the business name and summary;
  - key facts: business type, address, hours, phone, WhatsApp, email;
  - the pages, with their descriptions;
  - products and prices from the product sections;
  - the 50 newest articles (a post that redirects to the business's website is listed there);
  - the city pages.
  VentaIQ's own host has one too (features, industries, free tools, articles).
- **Voice:** articles add `speakable` (the headline and the opening answer) to their
  Article/BlogPosting data. The existing data (author, dates, FAQPage, BreadcrumbList,
  LocalBusiness, Product) already covers the rest.
- **MCP:**
  - `get_ai_search_status`: the training choice, robots.txt and llms.txt addresses, the
    llms.txt text, and 30 days of AI visits.
  - `set_ai_training`: asks first.
  - Website page hints: "How AI answers find me" and "AI training on my website".

### G12.2 Posts ready to be quoted (built)
The blog editor's SEO panel has a third score, **AI answers** (`seo-analysis.ts`), next to SEO
and readability, with "Fix with AI" where an existing action fits. The checks:
- **Answer first:** the opening paragraph answers in 20–70 words, not "In this article…".
- **Question subheadings:** headings phrased as the questions customers ask. English question
  words count at the start; Hindi and Hinglish question words (kya, kaise, kitna, क्या, कितने…)
  count anywhere.
- **Direct answers:** each question subheading is answered in the first 15–80 words below it.
- **FAQ:** 3 or more questions.
- **Facts with numbers:** prices, sizes, thickness, years; 5 or more.
- **Sources:** a Sources block or 2 or more outside links.
- **A list or a table.**
- **Updated within a year:** good up to 365 days, so-so up to 730.
- **A named author.**

### G12.3 Visits and enquiries from AI answers (built)
- **Recording:** the site tracker keeps where a visit started (the referring page and its
  utm_source) for the tab's session. A visit sent by ChatGPT, Perplexity, Gemini, Copilot,
  Claude, Meta AI, Grok, DeepSeek or others (`aiEngineOf`) is counted as `ai:<engine>`. A
  WhatsApp click, call or form on that visit is counted as `ai_lead:<engine>`.
- **Where it shows:** Website → Numbers → "Visits from AI answers", per engine, with the pages
  they landed on. MCP: `get_ai_search_status`.
- **Fixed on the way:** visits to blog posts, the blog list and city pages were never counted.
  Only the site's own pages were, so a post's "views" stayed at 0. They are counted now. Made-up
  addresses are still refused: a post or city page must exist.

### G12.4 How often AI answers name the business (built)
Decided: Gemini first, weekly, up to 20 questions, on every plan.
- **Questions:** Website → AI answers. The owner adds up to 20 questions a customer might ask an
  AI assistant, without the business's name (`ai_visibility_questions`). Suggestions come from
  three places (`suggestQuestions`):
  - Google searches of 3 or more words from Search Console;
  - customers' questions in the inbox (G2.2);
  - "Best <trade> supplier in <city>", "Where to buy <product> in <city>" and
    "<product> price in India", with the city taken from the local pages' cities or the
    address.
- **Asking:** each question goes to Gemini with Google Search (`generateGroundedText`), worded
  as a customer would ask. The answer's last line lists the businesses named, in order.
  - The daily job (`sites` queue, `ai-visibility`, 04:10 IST) asks the questions of every
    business last checked 7 or more days ago.
  - "Check now" works once a day.
  - Each asking is charged to the marketing AI budget (`marketing_ai_visibility`), about $0.04
    (₹3–4). A run stops when the budget is used up.
- **Reading an answer** (`readAnswer`, kept in `ai_visibility_checks`):
  - **Named:** the business appears in the list of businesses or in the text, matched by its
    name without "Pvt Ltd" and similar, or by its website.
  - **Place:** its position in the list.
  - **Cited:** a cited site is the VentaIQ address, the own domain or the connected website.
    Gemini's links go through a Google redirect, so the cited site's domain comes from the
    link's title.
  - **Also kept:** the other businesses named, the sites cited, and the answer itself.
- **The page:**
  - share of questions where the business is named, named first, and cited;
  - visits from AI (G12.3);
  - week-by-week trend (8 weeks);
  - each question with its latest result and the full answer with its sources;
  - the businesses AI names most;
  - the sites AI reads for these questions (where to be listed; feeds G12.6).
- **MCP:** `get_ai_answers`, `suggest_ai_questions`, `add_ai_questions`, `remove_ai_question`,
  `check_ai_answers_now` (changes ask first), with hints on the page.
- **Later:** ChatGPT, Claude and Perplexity as more engines (`engine` column), when their keys
  are added.

### G12.5 AI readiness of the business's own website (built)
The website check (G7) has an AI section (`ai-readiness.util.ts`, `report.ai`). It shows on
Website → AI answers → "Your website", with a line and a link on the check result. It reads:
- **robots.txt for each AI crawler, following RFC 9309:** a crawler follows its own group,
  else `*`; the longest rule wins.
  - **Answer crawlers:** Googlebot (AI Overviews, AI Mode), Bingbot (Copilot, and ChatGPT
    search), OAI-SearchBot, Claude-SearchBot, PerplexityBot, Applebot.
  - **Training crawlers** (GPTBot, ClaudeBot, Google-Extended) are shown for information only:
    blocking them is fine.
- **Firewall:** the home page is fetched as OAI-SearchBot, PerplexityBot and Claude-SearchBot. A
  403/401/429/503, or a "checking your browser" page where normal visitors get the page, means
  a firewall turns AI away (often Cloudflare's "Block AI bots").
- **llms.txt** at the root.
- **Structured data:** business (Organization / LocalBusiness), FAQPage, Article / BlogPosting.

**Result:** a 0–100 score and the fixes in order. Each fix has the steps for the site's platform
(WordPress: Yoast or Rank Math; Shopify: `robots.txt.liquid`; Cloudflare: Security → Bots;
others). When the site has no llms.txt, a ready one is made from the crawled pages to copy.

**Nothing is changed on the business's site:** WordPress, Shopify and the others offer no API
for robots.txt or root files, so the fixes are steps to follow.

**MCP:** `get_website_ai_readiness`, `check_website_for_ai`.

### G12.6 Mentions outside the website (built)
Website → AI answers → "Listings" (`ai_presence_listings`, `ai-presence.service.ts`).
- **The list:**
  - the usual sites for India: Google Business Profile, Bing Places, Apple Business Connect,
    JustDial, IndiaMART, TradeIndia, Sulekha, Facebook, Instagram, YouTube, LinkedIn;
  - the sites AI answers cited for the business's tracked questions (G12.4), with how often.
- **For each site:** the owner marks it listed, to do or not needed, and pastes the profile
  link. A link must be on that site.
- **Checking a profile page:** VentaIQ opens it and checks for the same name (without "Pvt Ltd"
  and such), phone (last 10 digits) and city (from the address, or the cities served).
  - Each listing is checked when its link is saved; "Check again" works once an hour.
  - A site that turns automated visitors away (JustDial often does) shows as "can't read",
    never as wrong.
- **Never** signs up, posts or claims a listing in the owner's name; it links to where the
  owner adds one.
- **MCP:** `get_ai_listings`, `set_ai_listing` (asks first), `check_ai_listings`.

## Risks and dependencies
- **Meta permissions:** publishing (`pages_manage_posts`, `instagram_business_content_publish`) is already needed; insights need `instagram_business_manage_insights` / `read_insights`; custom audiences need ads permissions.
- **WhatsApp refs:** customers can delete prefilled text, so attribution is "at least". We report "≥ N enquiries" and fall back to "first chat within 24 h of a link click from the same phone" only when a click carries the phone (website forms do; wa.me clicks don't).
- **Privacy:** click logs store no personal data; customer photos need explicit consent saved with the testimonial.
- **Licences:** every template, font, music track and stock clip must have its licence recorded.
- **Cost:** AI use stays inside the existing per-org marketing budget; voice/visualizer get their own caps.
