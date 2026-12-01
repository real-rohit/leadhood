# Meta App Review package — VentaIQ (WS7)

App: **VentaIQ**, App ID `2186641002210322`, portfolio Stone Expert `111429131792519`.
Login configuration: **`2478992035963463` "VentaIQ One Click Full"** (23 permissions + 3 features).
Written 2026-11-11 against branch `feat/meta-360` (WS1, WS2, WS3, WS5 merged; WS4, WS6, WS8 not in code).

Rule for every text below: it says only what the code does today. Where a permission has no working
feature yet, the text is marked **GAP** and must not be submitted until the feature ships (section 6).
Meta reviewers compare the text with the screencast; a claim they cannot see gets the permission rejected.

Contents: 1 Status per permission · 2 Texts + screencasts · 3 Data handling + Data Use Checkup ·
4 Legal URLs · 5 Reviewer test plan · 6 Gap list · 7 Submit order.

---

## 1. Status per permission

Ready = code + screen exist on `feat/meta-360`. Partial = part of what the permission allows is built.
Gap = nothing in code that needs this permission.

| # | Permission / feature | Status | Code (backend) | Screen (web) |
|---|---|---|---|---|
| 1 | `pages_show_list` | Ready | `social/accounts/meta-business-connection.service.ts` `discoverAssets` (`/me/accounts`), `meta-connect.service.ts` | Social Media → Settings → **Meta connection** → Connect Meta → "Choose what to connect" |
| 2 | `business_management` | Ready | same file: `/me/businesses`, `/{business}/owned_ad_accounts`, `client_ad_accounts`, `owned_whatsapp_business_accounts`, `owned_product_catalogs`, `adspixels`; `meta-ads/meta-catalog.service.ts` (`/{business}/owned_product_catalogs`) | same picker (Business, Ad account, WhatsApp numbers, Product catalog, Dataset) |
| 3 | `pages_manage_metadata` | Ready | `subscribePage` in `meta-business-connection.service.ts` (`POST /{page}/subscribed_apps`, fields messages + `feed` + `leadgen`), `messenger-graph.service.ts`, `instagram-graph.service.ts`, `social-setup-status.service.ts` (reads `subscribed_apps`) | happens on "Connect selected"; result visible in Social Media → Facebook tab (setup status) |
| 4 | `pages_messaging` | Ready | `messenger/services/messenger-webhook.service.ts` (receive), `messenger-graph.service.ts` (`POST /me/messages` text + media), `social/comments/social-comments.service.ts` (private reply with `recipient.comment_id`) | Inbox (`/dashboard/inbox`), Social Media → Facebook tab |
| 5 | `pages_read_engagement` | Ready | Page fields + Page token in `discoverAssets`; `social-publisher.service.ts` `recentFacebookPosts` (`/{page}/posts`), `facebookPermalink`; comment backfill reads `/{page}/posts` | Social Media → Posts, Comments |
| 6 | `pages_manage_posts` | Ready | `social/social-publisher.service.ts` `publishFacebook` (`/{page}/feed`, `/photos`, `/videos`, `photo_stories`, `video_reels`) | Social Media → Calendar / Posts → post composer |
| 7 | `pages_read_user_content` | Ready | `feed` webhook → `social-comments.service.ts` `ingest`; backfill `GET /{post}/comments` | Social Media → Comments |
| 8 | `pages_manage_engagement` | Partial | `social-comments.service.ts` `sendReplies` (`POST /{comment}/comments`) | Social Media → Comments → Reply. **Hide / delete a comment is not built.** |
| 9 | `pages_manage_ads` | Ready | `meta-ads/meta-ads-graph.client.ts` (`/{page}/leadgen_forms`), `social/growth/social-boost.service.ts` (ad creative with `object_story_spec.page_id`), `leadgen` webhook subscription | Settings → Meta Ads → **Lead forms**; Social Media → Posts → Boost |
| 10 | `leads_retrieval` | Ready | `meta-leadgen/*` (leadgen webhook → `GET /{leadgen_id}` → create or merge CRM lead, auto-reply), `meta-ads-graph.client.ts` (`/{form}/leads` hourly catch-up) | Settings → Meta Ads → **Leads from Meta forms**; Leads list |
| 11 | `ads_read` | Ready | `meta-ads-graph.client.ts` (`/{act}/insights`), `meta-ads-sync.service.ts`, `meta-ads-dashboard.service.ts`, `meta-cpl-alerts.service.ts` (`GET /{act}/ads`) | Meta Ads dashboard (`/dashboard/meta-ads`) |
| 12 | `ads_management` | Ready (narrow) | `social-boost.service.ts` (campaign, ad set, creative, ad), `meta-cpl-alerts.service.ts` (`status: PAUSED`), `meta-audiences.service.ts` (`customaudiences`, `usersreplace`, ad set exclusions) | Social Media → Posts → **Boost this post as a Meta ad**; Settings → Meta Ads → **Audiences from the CRM**, **Cost per lead warning** → Pause ad. **Full campaign builder (WS4) is not built.** |
| 13 | `catalog_management` | Ready | `meta-ads/meta-catalog.service.ts` (create catalog, `POST /{catalog}/items_batch`) | Settings → Meta Ads → **Meta product catalog** → Sync products |
| 14 | `instagram_basic` | Ready | Instagram account on the Page in `discoverAssets`; `instagram-graph.service.ts` `validateUserToken`; `social-competitors.service.ts` (`business_discovery`) | Connect picker (Instagram shown under its Page); Social Media → Instagram tab |
| 15 | `instagram_manage_messages` | Ready | `instagram/services/instagram-webhook.service.ts` (DMs, story replies, story mentions, ad referrals), `instagram-graph.service.ts` (`POST /me/messages`) | Inbox |
| 16 | `instagram_manage_comments` | Ready | `social-comments.service.ts` (webhook + `GET /{media}/comments`, `POST /{comment}/replies`, private reply) | Social Media → Comments |
| 17 | `instagram_content_publish` | Ready | `social-publisher.service.ts` `publishInstagram` (`/{ig}/media` IMAGE / VIDEO / REELS / STORIES / CAROUSEL → `media_publish`) | Social Media → post composer |
| 18 | `instagram_manage_insights` | Ready | `instagram/services/instagram-insights.service.ts` (`/{ig}/insights`, `/{media}/insights`, daily job) | Social Media → Performance; Instagram tab |
| 19 | `whatsapp_business_management` | Ready | `evolution/providers/meta-cloud-api.client.ts` (templates list/create/delete, `subscribed_apps`, `register`, phone number), WABA discovery in `meta-business-connection.service.ts` | Social Media → WhatsApp numbers → Connect → "WhatsApp Cloud API (official)"; Templates |
| 20 | `whatsapp_business_messaging` | Ready | `meta-cloud-api.client.ts` (`/{phone}/messages`, media), `controllers/meta-cloud-webhooks.controller.ts` | Inbox |
| 21 | `whatsapp_business_manage_events` | Ready | `meta-ads-graph.client.ts` (`GET/POST /{waba}/dataset`, `POST /{dataset}/events`), `meta-capi.service.ts` (Click-to-WhatsApp events, `action_source: business_messaging`) | Settings → Meta Ads → **Send lead results back to Meta (Conversions API)** |
| 22 | `read_insights` | **Gap** | none. No call to `/{page}/insights`. | none (WS8) |
| 23 | `instagram_shopping_tag_products` | **Gap** | none. No `product_tags` call. | none (WS8 / WS6) |
| F1 | Human Agent | **Gap** | none. `me/messages` is sent without `messaging_type: MESSAGE_TAG, tag: HUMAN_AGENT`. | none (WS8) |
| F2 | Business Asset User Profile Access | Ready | `messenger-graph.service.ts` `getUserProfile` (`GET /{psid}?fields=first_name,last_name,profile_pic`), called from `messenger-webhook.service.ts` | Inbox: contact name on a Messenger chat |
| F3 | Instagram Public Content Access | Partial (risk) | `social/comment-assist/comment-assist.service.ts` (`ig_hashtag_search`, `/{hashtag}/top_media`) | Social Media → **Comment queue**. See the warning in section 2, F3. |

Also in code but outside this login (do not mention in review texts): manual token paste for Meta Ads,
Instagram-login tokens (`graph.instagram.com`), DoubleTick and WhatsApp Web numbers, LinkedIn, YouTube.

---

## 2. Texts and screencast scripts

How to record every screencast (Meta's own rules):
- English UI (language switch = English), 1280 px wide or more, no cuts inside one flow, mouse visible.
- Start each video at the VentaIQ login page, log in as the test owner (section 5).
- Show the Facebook Login dialog with the permission in the list at least once per video (Connect Meta).
  If already connected: Social Media → Settings → Meta connection → Disconnect → Connect Meta again.
- Add a caption or voice line naming the permission at the moment it is used.
- Show the result on the Meta side too (Page, Instagram app, Ads Manager, WhatsApp on a phone).
- One video per permission is safest. Videos A–H below can be cut into per-permission clips; each
  permission's script says which video and which minute range to use.

### Shared opening: "Connect Meta" (used by 1, 2, 3, 14 and as the first 60 seconds of every video)
1. Open `https://ventaiq.ai/login`, log in as the test owner.
2. Left menu → **Social Media** → tab **Settings** → card **Meta connection** ("One Facebook sign-in for
   everything…") → press **Connect Meta**.
3. Facebook dialog opens: log in as the test Facebook user, pick the business, tick the test Page, the
   Instagram account, the ad account, the WhatsApp account and the catalog, press Continue. Pause two
   seconds on the permission list screen.
4. Back in VentaIQ the window **Choose what to connect** shows: Business, Facebook Pages and Instagram,
   Ad account, WhatsApp numbers, Product catalog, Dataset (pixel). Tick the test assets → **Connect selected**.
5. The card shows **Connected**, the chosen assets by name and "Sign-in does not expire".

---

### 1. pages_show_list — Ready
```
VentaIQ is a CRM for small businesses. A business owner connects their Facebook Page to VentaIQ with
Facebook Login for Business. We use pages_show_list to show the owner the list of Pages they manage,
so they can choose which Page(s) VentaIQ should work with.

After login we call /me/accounts and show each Page by name in the "Choose what to connect" window.
The owner ticks a Page and presses "Connect selected". Only the ticked Pages are saved in that
business's workspace; Pages that are not ticked are not stored or used.
```
Screencast (video A, shared opening): steps 1–5. Point at the Page list in step 4 and the Page name on
the card in step 5.

### 2. business_management — Ready
```
VentaIQ uses business_management to find the business assets that belong to the Business Portfolio
the owner selected during login, so the owner can connect everything in one step instead of pasting IDs.

After login we read the portfolios the person manages (/me/businesses) and, for each one, its ad
accounts, WhatsApp Business Accounts with their phone numbers, product catalogs and datasets (pixels).
We show them by name in the "Choose what to connect" window and save only the ones the owner ticks.
When the owner switches on catalog sync and has no catalog yet, we create one catalog named
"VentaIQ products" in their own portfolio.

We do not change business settings, people, roles or billing.
```
Screencast (video A): shared opening; in step 4 point at Business, Ad account, WhatsApp numbers, Product
catalog and Dataset sections. Then Settings → Meta Ads to show the ad account filled in from the login.

### 3. pages_manage_metadata — Ready
```
VentaIQ uses pages_manage_metadata to subscribe the connected Page to our app's webhooks. Without
this, customer messages, comments and lead form submissions would not reach the business's VentaIQ inbox.

When the owner presses "Connect selected", we call POST /{page-id}/subscribed_apps for each chosen
Page with the fields for messages, feed (comments) and leadgen. We also read the Page's subscription
to show a setup status in VentaIQ. We do not change any other Page setting.
```
Screencast (video A + B): shared opening, then send a Messenger message to the test Page from a second
Facebook account → open VentaIQ **Inbox** → the message is there within seconds. Say: "The message
arrives because the Page was subscribed to the webhook at connect time."

### 4. pages_messaging — Ready
```
VentaIQ uses pages_messaging so a business can read and answer the Messenger conversations of its
own Facebook Page from the VentaIQ team inbox.

1. When a customer messages the Page, our webhook receives the message and shows it in the business's
   inbox, linked to a lead.
2. A sales agent types a reply in the inbox, or the business's AI assistant (if the business switched
   it on for that Page) writes the reply, and we send it with the Send API (/me/messages) as the Page.
3. When a customer comments on a Page post and the business uses "Also send a private message", we
   send one private reply to that comment (only within 7 days of the comment, once per comment).

Messages are sent only to people who messaged or commented on the Page first, inside the standard
24-hour window. Conversations are visible only to that business's team.
```
Screencast (video B, Messenger):
1. Second Facebook account (the "customer") opens the test Page and sends "Hi, price of white marble?".
2. VentaIQ → **Inbox**: the chat appears with the Messenger icon and the customer's name. Open it.
3. Type "Hello, it is Rs 120 per sq ft. Which city?" → Send.
4. Show the customer's Messenger: the reply arrived from the Page.
5. Optional: Social Media → Facebook tab, show the Page with mode "Active (Auto-Reply)" and a second
   message answered by the AI.
Test data: test Page, one customer Facebook account with a role on the app (tester).

### 5. pages_read_engagement — Ready
```
VentaIQ uses pages_read_engagement to read the connected Page's own content and basic details: Page
name and picture for the connect screen, the Page's recent posts and their links.

We use it to (1) show the Page in the connected accounts list, (2) show the link of each post the
business published from VentaIQ, (3) read the Page's recent post texts so the AI caption helper writes
in the business's own style, and (4) list the Page's posts when the owner asks VentaIQ to bring in
comments from the last days.
```
Screencast (video C, publishing): after publishing a post (permission 6), on Social Media → **Posts**
click **Open the live post** on the published post → the post opens on the Page. Then Comments tab →
**Answer older comments** → comments of older Page posts appear after a minute.

### 6. pages_manage_posts — Ready
```
VentaIQ uses pages_manage_posts so a business can create, schedule and publish posts on its own
Facebook Page from VentaIQ's Social Media planner.

A team member writes the post (text, photo(s), video, reel or story) in the post composer, picks the
Page, and presses "Publish now" or "Schedule". When the business keeps "approval needed" on, an owner
or admin approves the post first. VentaIQ then publishes it to the Page (/{page-id}/feed, /photos,
/videos, video_reels, photo_stories) and shows the published post with its link.

Nothing is published without a person creating or approving the post in VentaIQ.
```
Screencast (video C):
1. Social Media → **Posts** → New post. Pick the Facebook Page, type a caption, upload one product photo.
2. Press **Publish now** ("Publishing now — it will appear within a minute").
3. Refresh; the post shows as published with a link. Open the link: the post is live on the Page.
4. Second post: set "When to publish" 5 minutes ahead → **Schedule** → show it on the **Calendar** tab.
Test data: 2 product photos (JPG, 1080 px), one 10-second MP4.

### 7. pages_read_user_content — Ready
```
VentaIQ uses pages_read_user_content to read the comments that people write on the connected Page's
posts, so the business does not miss buying enquiries left as comments.

New comments arrive by the feed webhook (and by a one-time "Answer older comments" read of
/{post-id}/comments). Each comment is shown in Social Media → Comments with the commenter's name, the
text and the post. Comments that look like an enquiry (for example "price?", "send details") are
marked and can be turned into a lead. The business can then answer the comment (pages_manage_engagement).

Comments are shown only to that business's team.
```
Screencast (video D, comments):
1. Customer account comments "What is the price? Delivery to Jaipur?" on a post of the test Page.
2. VentaIQ → Social Media → **Comments**: the comment appears with the customer's name and post.
3. Show it marked as an enquiry and press **Make lead** ("Lead created.") → **Open lead**.

### 8. pages_manage_engagement — Partial
```
VentaIQ uses pages_manage_engagement so a business can answer comments on its own Page's posts from
the VentaIQ Comments screen.

A team member opens a comment in Social Media → Comments, presses "Reply", types the answer and presses
"Send"; VentaIQ posts it as a reply under the comment as the Page (POST /{comment-id}/comments). When
the business switches on "Reply automatically to new enquiries", VentaIQ posts one short public reply
(written by the business's AI assistant or a fixed text the business saved) under each enquiry comment.

We do not like, hide or delete comments.
```
GAP: hide / delete comment are in the WS8 plan, not in code. The text above is true today. If WS8 adds
hide/delete before submitting, change the last line and add those clicks to the video.
Screencast (video D, continued): on the comment from 7 → **Reply** → type "Thank you! Sending details
in a message." → **Send** ("Reply sent."). Open the post on Facebook: the reply is under the comment
as the Page.

### 9. pages_manage_ads — Ready
```
VentaIQ uses pages_manage_ads for two things a business does with its own Page:

1. Lead forms: we list the Page's instant forms (/{page-id}/leadgen_forms) in Settings → Meta Ads →
   Lead forms so the owner can map each form question to a CRM field, and we subscribe the Page to the
   leadgen webhook so new form leads reach VentaIQ in real time.
2. Boost: when the owner presses "Boost" on a post published from VentaIQ, we create an ad in the
   business's ad account that uses the Page as the ad's identity (object_story_spec.page_id).

Both are started by the business owner or admin inside VentaIQ.
```
Screencast (video E, lead ads): Settings → **Meta Ads** → **Lead forms**: the test Page's instant form
is listed with its questions → map "city" to the City field → **Save** ("Form mapping saved…"). Then
the boost flow of permission 12, pointing at the Page name in the ad preview in Ads Manager.

### 10. leads_retrieval — Ready
```
VentaIQ uses leads_retrieval to bring the leads from a business's own Meta instant forms into that
business's CRM, so the sales team can answer within seconds instead of downloading CSV files.

1. The Page is subscribed to the leadgen webhook. When a person submits the form, we receive the
   leadgen id and read that one submission (GET /{leadgen-id}).
2. We create a lead in the business's CRM (or join it to an existing lead with the same phone number),
   save the form answers on the fields the owner mapped, and record which campaign and ad it came from.
3. If the owner switched on "Send the first message", the business's WhatsApp number sends its approved
   template to the phone number the person entered in the form.
4. An hourly read of /{form-id}/leads catches anything the webhook missed. The owner can also import
   earlier submissions ("Import earlier form leads": Check, then Import).

Lead data is visible only to that business's team and is used only to contact the person about the
enquiry they submitted.
```
Screencast (video E, continued):
1. Settings → Meta Ads → **Leads from Meta forms** → switch on **Create leads from form submissions**.
2. New browser tab: Meta **Lead Ads Testing Tool** (developers.facebook.com/tools/lead-ads-testing) →
   pick the test Page and form → Create lead (name "Review Test", phone = the test customer number).
3. VentaIQ → **Leads**: "Review Test" appears within seconds, source Meta form. Open it: form answers
   are on the lead, campaign / ad shown.
4. Back on the settings card: "Last 7 days: 1 new".
5. Optional: Import earlier form leads → Days back 7 → **Check** → **Import**.
Note: the settings card says test leads from the testing tool do not get the auto-reply; show the
auto-reply with a real form submission from the test ad preview if needed.

### 11. ads_read — Ready
```
VentaIQ uses ads_read to show a business the results of its own Meta ads next to what happened to
those leads in the CRM.

Every hour we read insights for the ad account the owner connected (/{ad-account}/insights: spend,
impressions, clicks, leads per campaign, ad set and ad) and the list of active ads. The Meta Ads
dashboard in VentaIQ shows spend, cost per lead, cost per qualified lead, cost per visit, cost per
sale and return on ad spend per campaign, ad set and ad, using the CRM stage of each lead that came
from that ad. A daily check tells owners on WhatsApp when an ad's cost per lead is over the limit
they set.

Ad data is read only for the ad account the business connected and shown only to that business.
```
Screencast (video F, ads): left menu → **Meta Ads** → press **Sync** → the table fills with campaigns:
spend, leads, CPL, qualified, sales, ROAS. Switch between campaign / ad set / ad tables. Open Ads
Manager in a second tab and show the same campaign name and spend.
Test data: an ad account with at least one campaign that has spend (a small real lead campaign on the
test Page for 2–3 days is enough; a brand-new empty ad account shows an empty table).

### 12. ads_management — Ready (narrow scope)
```
VentaIQ uses ads_management for three actions a business owner starts inside VentaIQ, all on the
business's own ad account:

1. Boost a post: on a post published from VentaIQ the owner presses "Boost", picks the goal (message
   on WhatsApp or fill a form), the daily budget and the number of days, and presses "Run the ad" or
   "Create paused". We create the campaign, ad set, creative and ad in their ad account and show a
   link to it in Ads Manager.
2. Pause an ad: the "Cost per lead warning" list shows active ads over the owner's cost limit; the
   owner presses "Pause ad" and confirms, and we set that ad to PAUSED. Nothing is paused on its own.
3. Audiences from the CRM: when the owner switches it on, we create a custom audience of the
   business's own best customers and an exclusion audience (existing customers, lost leads) in their ad
   account, update them daily with SHA-256 hashed phone numbers, and create one lookalike audience.

We do not change budgets, bids or targeting of ads that the business made elsewhere, except adding the
exclusion audience to ad sets when the owner asks for it.
```
Not built (WS4): full campaign creation (Click-to-WhatsApp / Instant Form / catalog ads from scratch),
automatic budget rules. Do not describe them.
Screencast (video F, continued):
1. Social Media → **Posts** → a published post with a photo → menu → **Boost as Meta ad** → window "Boost this post as a
   Meta ad" → goal "Message on WhatsApp", budget 200 a day, 2 days → **Create paused**.
2. Message "Ad made paused in your ad account." → **Open in Ads Manager** → the new campaign, ad set and
   ad are there, paused.
3. Settings → Meta Ads → **Cost per lead warning** → an ad in the list → **Pause ad** → confirm → "Ad
   paused"; show it paused in Ads Manager.
4. **Audiences from the CRM** → switch on **Sync every day** → **Sync now** → open Ads Manager →
   Audiences: "VentaIQ" audiences exist.
Test data: CRM with 100+ leads with phone numbers (a lookalike needs 100+ matched people; say so if
the lookalike is not made in the video).

### 13. catalog_management — Ready
```
VentaIQ uses catalog_management to keep a business's Meta product catalog in step with the products
it already keeps in VentaIQ, so the business can use them in ads and shops without typing them twice.

When the owner switches on "Sync products" in Settings → Meta Ads → Meta product catalog, we use the
catalog chosen at login (or create one catalog named "VentaIQ products" in the business's portfolio)
and send each product with a photo and a price to it (POST /{catalog-id}/items_batch): name,
description, photo link, price, link to the business's public catalogue page. Products changed or
removed in VentaIQ are updated or removed in the Meta catalog. The card shows how many products are
on Meta and how many were left out.

We only write to the catalog the business chose. We do not read other catalogs.
```
Screencast (video G, catalog): Products → show 5 products with photo and price → Settings → Meta Ads →
**Meta product catalog** → switch on **Sync products** → run sync → "5 of 5 products on Meta" → open
Meta Commerce Manager → the catalog → Items: the same 5 products.
Known limit: prices are sent in INR only (WS6 will use the org currency).

### 14. instagram_basic — Ready
```
VentaIQ uses instagram_basic to read the profile of the Instagram professional account that is linked
to the Facebook Page the business connected: its id, username, name and profile picture.

We show it in the "Choose what to connect" window under its Page so the owner can confirm the right
account, and we use the account id for the Instagram features the owner then uses in VentaIQ: inbox
(instagram_manage_messages), comments (instagram_manage_comments), publishing
(instagram_content_publish) and insights (instagram_manage_insights). We also read the account's own
recent captions so the AI caption helper writes in the business's style.
```
Screencast (video A): shared opening; in step 4 point at the Instagram username under the Page; in
step 5 at the Instagram account on the card; then Social Media → **Instagram** tab ("Connected as @…").

### 15. instagram_manage_messages — Ready
```
VentaIQ uses instagram_manage_messages so a business can read and answer the direct messages of its
own Instagram professional account from the VentaIQ team inbox.

1. When a customer sends a DM, replies to a story or mentions the business in a story, our webhook
   receives it and shows it in the business's inbox, linked to a lead.
2. A sales agent types a reply, or the business's AI assistant (if switched on) writes it, and we send
   it with /me/messages as the business's Instagram account.
3. When a customer comments on a post and the business uses "Also send a private message", we send one
   private reply to that comment.

Messages are sent only to people who contacted the business first, inside the 24-hour window.
```
Screencast (video B, Instagram part): customer Instagram account sends a DM "Do you ship to Delhi?" →
VentaIQ **Inbox** shows the chat with the Instagram icon → agent replies → reply seen in the Instagram
app on the customer's phone (screen recording or phone mirrored).
Test data: test Instagram professional account linked to the test Page, "Allow access to messages"
on in the Instagram app; a second Instagram account added as an Instagram tester on the app.

### 16. instagram_manage_comments — Ready
```
VentaIQ uses instagram_manage_comments so a business can see and answer the comments on its own
Instagram posts from the VentaIQ Comments screen.

New comments arrive by webhook (and by a one-time read of /{media-id}/comments when the owner asks to
bring in earlier comments). Each is shown in Social Media → Comments with the username, text and post.
A team member presses "Reply", types the answer and presses "Send"; we post it as a reply
(POST /{comment-id}/replies). With "Reply automatically to new enquiries" on, VentaIQ posts one short
reply under each enquiry comment (AI-written or the business's fixed text).

We do not hide or delete comments.
```
Screencast (video D, Instagram part): customer comments "Price please" on the test account's post →
Social Media → **Comments** shows it → **Reply** → "Sent you the details" → **Send** → show the reply
under the comment in the Instagram app.

### 17. instagram_content_publish — Ready
```
VentaIQ uses instagram_content_publish so a business can publish and schedule content on its own
Instagram professional account from VentaIQ's Social Media planner.

A team member creates the post in the composer (photo, carousel, video, reel or story, with caption),
picks the Instagram account and presses "Publish now" or "Schedule"; with approval on, an owner or
admin approves it first. VentaIQ creates the media container (/{ig-id}/media), waits until it is
ready, publishes it (/{ig-id}/media_publish) and shows the published post with its link.

Nothing is published without a person creating or approving the post in VentaIQ.
```
Screencast (video C, Instagram part): New post → pick Instagram → photo + caption → **Publish now** →
after a minute the post shows as published → open the link → live on Instagram. Repeat with a reel
(MP4, 9:16, 5–15 s) if time allows.

### 18. instagram_manage_insights — Ready
```
VentaIQ uses instagram_manage_insights to show a business how its own Instagram account and posts
perform, next to the enquiries those posts brought.

Once a day (and when the owner presses sync) we read the account's insights (/{ig-id}/insights:
reach, views, interactions, follower count) and each recent post's insights (/{media-id}/insights:
reach, likes, comments, saves, shares, views). Social Media → Performance shows these numbers per post
together with link clicks, enquiries and won deals from the CRM, and the weekly report uses them to
suggest what to post next.

The numbers are shown only to that business's team.
```
Screencast (video H, insights): Social Media → **Performance** → table of published posts with reach,
likes, comments, saves, shares → open the same post's insights in the Instagram app and show matching
numbers.
Test data: an Instagram account with 100+ followers and posts older than 24 hours with some reach
(Meta returns no follower insights under 100 followers).

### 19. whatsapp_business_management — Ready
Text: keep the approved wording in `meta-tech-provider/03-meta-form-texts.md`, plus one line:
```
5. With the one Facebook sign-in ("Connect Meta") we list the WhatsApp Business Accounts and phone
   numbers of the business's portfolio so the owner can tick the number to use, and we read the
   account's dataset id for the Conversions API setting.
```
Screencast: script 2 in `03-meta-form-texts.md` (Social Media → WhatsApp numbers → Connect →
"WhatsApp Cloud API (official)" → Embedded Signup → number connected → Templates → create → Pending in
VentaIQ and in WhatsApp Manager).

### 20. whatsapp_business_messaging — Ready
Text and screencast: as in `03-meta-form-texts.md` (script 1). Use a real phone as the customer.

### 21. whatsapp_business_manage_events — Ready
```
VentaIQ uses whatsapp_business_manage_events to send conversion events for a business's own
Click-to-WhatsApp ads to the dataset of its WhatsApp Business Account, so Meta can optimise the
business's ads for real sales instead of chats.

When a customer starts a WhatsApp chat from the business's ad, the incoming message carries a click id
(ctwa_clid). When that lead later reaches a stage in the business's CRM (lead submitted, qualified,
order placed), we send one event (LeadSubmitted, QualifiedLead, Purchase with the order value) to
POST /{dataset-id}/events with action_source "business_messaging", the WhatsApp Business Account id
and the click id. The owner switches this on in Settings → Meta Ads → "Send lead results back to
Meta (Conversions API)" and can send a test event from the same card.

Events are sent only for the business's own ad leads and only to the business's own dataset.
```
Screencast (video F, last part): Settings → Meta Ads → **Send lead results back to Meta (Conversions
API)** → dataset shown → switch on → paste the Events Manager test code → **Send test event** ("Test event sent") → open Events
Manager → the WhatsApp dataset → Test events: the event is listed.
Test data: a Click-to-WhatsApp ad on the test number and one chat started from it (so a `ctwa_clid`
exists), or the test-event button with a test code.

### 22. read_insights — GAP, do not submit yet
No code calls Page insights. Planned in WS8 ("Page + IG insights dashboards"). Draft text to use only
after WS8 ships a Page insights view:
```
VentaIQ uses read_insights to show a business the performance of its own Facebook Page and Page posts
(reach, views, engagement, follower growth) in Social Media → Performance, next to the enquiries and
sales those posts brought in the CRM.
```
Screencast (after WS8): Social Media → Performance → Facebook Page section with reach / engagement per
post → compare with Meta Business Suite → Insights.

### 23. instagram_shopping_tag_products — GAP, do not submit yet
No code. Planned in WS8 / WS6. Needs an approved Instagram Shop on the test account. Draft text:
```
VentaIQ uses instagram_shopping_tag_products so a business can tag products from its own Meta catalog
on the Instagram posts it publishes from VentaIQ. In the post composer the team member picks products
from the business's catalog; VentaIQ adds them as product tags when it publishes the post.
```
Screencast (after it ships): composer → pick Instagram → photo → "Tag products" → pick 1 product →
Publish → post in the Instagram app shows the product tag.

### F1. Human Agent — GAP, do not submit yet
No message is sent with the `HUMAN_AGENT` tag. Today every Messenger / Instagram reply (person or AI)
goes inside the 24-hour window. Planned in WS8. Meta's rule: the tag is for a **human** answering a
user's question within 7 days; AI / automatic messages must never use it. The build must tag only
messages typed by a logged-in team member, never AI or follow-up sends. Draft text:
```
VentaIQ's inbox is used by the business's sales agents to answer customer questions on Messenger and
Instagram. Some questions (price for a custom size, stock check at the factory, a quotation) cannot be
answered within 24 hours, for example over a weekend. We use the Human Agent tag only when a logged-in
human agent types and sends a reply to a customer's open question more than 24 hours and less than 7
days after the customer's last message. Automatic and AI-written messages never use the tag.
```
Screencast (after it ships): a chat whose last customer message is 2 days old → agent types a reply →
Send → reply delivered; then show that the AI / automatic reply is blocked on the same chat.

### F2. Business Asset User Profile Access — Ready
```
When a customer messages a business's Facebook Page, VentaIQ reads that customer's first name, last
name and profile picture (GET /{psid}?fields=first_name,last_name,profile_pic) and shows the name on
the conversation and on the lead in the business's inbox, so sales agents know who they are talking to
and can greet the customer by name. The profile is read only for people who messaged the Page, is
shown only to that business's team, and is not used for anything else.
```
Screencast (video B): the Messenger chat in the Inbox shows the customer's real name (not an id); open
the lead → the name is on the lead.

### F3. Instagram Public Content Access — Partial, review risk
What the code does: for hashtags the owner saved, `ig_hashtag_search` + `/{hashtag}/top_media` read
public top posts (caption, like and comment counts, link). They land in Social Media → **Comment
queue**, where the AI drafts a comment and a team member posts it by hand through the VentaIQ browser
extension.

**Warning for the lead session:** Meta approves this feature for hashtag monitoring, content discovery
and sentiment / trend analysis. Using hashtag results to place comments on strangers' posts through a
browser extension is outside those uses and can be read as automated engagement; showing it in the
screencast risks rejection of this feature and extra scrutiny of the whole submission. Options:
(a) do not request F3 now and remove it from the login config; (b) ship a read-only "Hashtag watch"
view first (top posts for the business's hashtags, with counts, for content ideas) and submit only
that. Text for option (b), true only once that view exists:
```
VentaIQ uses Instagram Public Content Access so a business can follow the hashtags of its own trade
(for example #italianmarble) and see the top public posts for each: caption, like and comment counts
and a link. The business uses this to see which kinds of posts work in its market and plan its own
content. We read at most 30 hashtags a week per business, keep the post link and counts, and do not
store or show who posted. No private content is accessed.
```
Also note: `business_discovery` (Social Media → AI planner → **Competitors on Instagram**) needs only
`instagram_basic`, not this feature.

---

## 3. Data handling questionnaire and Data Use Checkup

### Data handling answers (App Review → Data handling)
| Question | Answer |
|---|---|
| Do you have data processors or service providers that will have access to Platform Data? | Yes |
| Processors / service providers | Hostinger (cloud server hosting: application, database, mail), Cloudflare R2 (media file storage), Anthropic (Claude API: writes text replies and summaries), Google (Gemini API: reads photos and audio, embeddings). Add any other provider that is live at submit time (check Settings → AI models of the reviewer org and the prod env). |
| What each processor does | Hosting and storage hold the data. AI providers receive the conversation text or media of one business to generate a reply or summary for that same business, under paid API terms (not used to train models). |
| Where is the data processed | India and the countries where these providers run their services (EU / US data centres). |
| Who is responsible for all Platform Data | STONE EXPERT (partnership firm), Kishangarh, Rajasthan, India |
| In which country is that entity | India |
| Have you provided Platform Data to public authorities in the past 12 months in response to national security requests? | No |
| Policies for requests from public authorities | Required review of the legality of each request; challenge requests we consider unlawful; data minimisation (disclose the minimum needed); documentation of each request and our response. |
| Do you sell Platform Data? | No |
| Do you use Platform Data for advertising, other than for the business that owns it? | No. A business's own data is used for that business's own ads only when it switches on Conversions API, audiences or catalog sync. |
| Is Platform Data shared between your customers? | No. Every row is scoped to one organisation; one business never sees another's data. |
| Data deletion | Instructions URL (section 4). In-app: Disconnect Meta, delete a Page / Instagram account / WhatsApp number, delete account. By email within 30 days (active systems) and 90 days (backups). |
| Security | HTTPS everywhere, role-based access per organisation, the Meta sign-in token and Page tokens of the one-click connection are encrypted at rest (AES, `social-crypto.util.ts`), webhook signature check (`x-hub-signature-256`), tokens are never sent to the browser. |

Do not claim: "all tokens encrypted". Page tokens in `messenger_instances` / `instagram_instances`,
the WhatsApp token in `whatsapp_instances.metadata` and a manually pasted ads token are still stored
plain (section 6, item 9).

### Data Use Checkup notes (yearly certification, per permission)
For each permission the owner certifies "we use it as described and comply with Platform Terms and
Developer Policies". Use the one-line usage from section 1. Points to be able to prove:
- Allowed use only: every permission maps to a visible feature (section 1). The three gaps must be
  built or removed from the login config before certifying.
- No selling, no data brokers, no profile building across businesses, no surveillance use.
- Lead form data (`leads_retrieval`) is used only to contact the person about that enquiry; it is put
  into a custom audience only when the business switches on "Audiences from the CRM" (hashed).
- User profile (F2): name and picture only, shown to the business the person messaged.
- Deletion: disconnect deletes the sign-in token; deleting an instance deletes its token; workspace
  deletion on request within 30 / 90 days.
- Meta's Restricted-data rule: no decisions about eligibility (housing, employment, credit) are made
  from Platform Data. AI replies are sales answers only.
- Messaging windows: Messenger / Instagram sends happen inside 24 hours (no tag) until F1 ships.
- Keep the privacy policy URL reachable without login and listing Meta data (done in this branch).

---

## 4. Legal URLs (App settings → Basic)

| Field | URL | Status |
|---|---|---|
| Privacy Policy URL | https://ventaiq.si/privacy | 200 on 2026-11-11 (also on ventaiq.ai and ventaiq.in) |
| Terms of Service URL | https://ventaiq.si/terms | 200 |
| User data deletion → Data deletion instructions URL | https://ventaiq.si/data-deletion | 200 |

The same pages are served on ventaiq.ai (main domain since 2026-11-10) and ventaiq.in. Use one domain
for all three fields and add it under App domains; `03-meta-form-texts.md` still says ventaiq.in.

Checked against the Meta data the app receives. Edited in this branch (English only, live after merge + deploy):
- `frontend/src/app/privacy/page.tsx` section 4: was WhatsApp + one line on lead forms / ads. Added
  Facebook Pages and Messenger (messages, sender name and picture, comments, posts), Instagram (DMs,
  comments, publishing, insights), public Instagram content (hashtags, competitor accounts), ads, lead
  form fields, catalogs and datasets; the uses (inbox, publishing, leads, ad reports, boost / pause);
  a new paragraph "Data we send to Meta for a business" (catalog sync, Conversions API, hashed custom
  audiences); "use it for advertising" corrected to "our own advertising"; exact disconnect path.
- `frontend/src/app/data-deletion/page.tsx`: added the in-VentaIQ disconnect path (Meta connection →
  Disconnect; delete a Page / Instagram / WhatsApp number in its tab), what stays in the workspace
  until a deletion request, that catalogs / audiences / events created in the business's Meta account
  stay there and where to delete them, and the full list of what a workspace deletion removes.
- `frontend/src/app/terms/page.tsx` section 3: what connecting Meta lets VentaIQ do, ad spend is
  charged by Meta, the business is responsible for its content, ads and customer permission.

Not present in code: a Meta **data deletion callback** and a **deauthorize callback** endpoint. The
instructions URL is enough for review. A deauthorize callback that marks the connection disconnected
when a business removes the app on Meta's side would make the privacy text ("we delete the stored
tokens") true without waiting for the daily token check (section 6, item 8).

---

## 5. Reviewer test plan

### Test accounts and roles
| What | Setup | Used for |
|---|---|---|
| VentaIQ reviewer workspace | New org "Meta Review Demo" on prod. User `reviewer@…` with role **owner** (sees Settings, Meta Ads, Social settings). Second user with role **agent** (inbox only) to show per-role access. Login by email + password (give both in the App Review "instructions" box; OTP login must be off for this user or the reviewer cannot get in). | every screencast and for the reviewer's own login |
| Facebook test user A ("business owner") | Real Facebook account with Admin role on the app, admin of the test portfolio and Page. Not a Meta "test user" (test users cannot own WABAs or run ads). | Connect Meta |
| Facebook user B ("customer") | Second real account added under App roles → Testers. | sends Messenger messages, comments |
| Instagram customer | Second Instagram account, added as Instagram tester. | DMs, comments |
| Phone as WhatsApp customer | A real number added as a recipient of the test WABA number. | WhatsApp messaging |

While the app's permissions are in standard access, only people with a role on the app can be the
customer. Say this in the review notes so the reviewer uses the given credentials, not their own Page.

### Meta assets to prepare (all under one test Business Portfolio)
1. Facebook Page "VentaIQ Demo Stone" with 3–5 posts.
2. Instagram professional (business) account linked to that Page, 100+ followers if possible, 5+
   posts older than 24 h, "Allow access to messages" on (Instagram app → Settings → Messages → Connected tools).
3. Ad account with a payment method; one small **Instant Form** lead campaign on the Page (form with
   name, phone, city) and one **Click-to-WhatsApp** campaign, run 2–3 days so insights exist.
4. WhatsApp Business Account with the Meta test number (or a spare real number), 2 recipient phones,
   one approved UTILITY template (for the lead form auto-reply).
5. Product catalog (empty is fine; VentaIQ fills it) and a dataset (pixel) in Events Manager; note
   the test event code.
6. In the app dashboard: Webhooks → Page object subscribed to `messages`, `message_echoes`, `messaging_postbacks`, `messaging_referrals`,
   `feed`, `leadgen`; Instagram object `messages`, `comments`; WhatsApp `messages`. Callback URLs on
   the prod API host with the verify token.
7. Login config `2478992035963463` set in prod env (`META_UNIFIED_CONFIG_ID`,
   `NEXT_PUBLIC_META_UNIFIED_CONFIG_ID`) and `feat/meta-360` deployed.

### Data to seed in the reviewer workspace
- 8–10 products with photo and price (catalog sync, post photos).
- Lead stages: New, Qualified, Visit, Won; 100+ leads with phone numbers (import CSV) for audiences.
- 3 leads from the real form ad moved to Qualified / Won with an order value (ROAS and CAPI rows).
- Cost per lead limit set low (for example 1) so the test ad appears in "Cost per lead warning".
- 2 published posts (one Facebook, one Instagram) and 1 scheduled post.
- 2 comments and 2 chats per channel from the customer accounts.
- Meta Ads settings: "Create leads from form submissions" on, auto-reply template picked.
- Language English; AI auto-reply on for the Page so one AI answer can be shown.

### Videos to record
| Video | Covers | Length |
|---|---|---|
| A Connect Meta | pages_show_list, business_management, pages_manage_metadata, instagram_basic | 2–3 min |
| B Inbox | pages_messaging, instagram_manage_messages, Business Asset User Profile Access | 3 min |
| C Publishing | pages_manage_posts, pages_read_engagement, instagram_content_publish | 3–4 min |
| D Comments | pages_read_user_content, pages_manage_engagement, instagram_manage_comments | 3 min |
| E Lead forms | leads_retrieval, pages_manage_ads | 3 min |
| F Ads | ads_read, ads_management, whatsapp_business_manage_events | 4–5 min |
| G Catalog | catalog_management | 2 min |
| H Insights | instagram_manage_insights | 2 min |
| WhatsApp 1 + 2 | whatsapp_business_messaging, whatsapp_business_management (scripts in `03-meta-form-texts.md`) | 2 + 3 min |

Reviewer instructions box (paste, fill the blanks):
```
Login: https://ventaiq.ai/login  Email: ________  Password: ________ (role: owner, workspace "Meta Review Demo").
The workspace is already connected to our test Page "VentaIQ Demo Stone", its Instagram account,
ad account, WhatsApp test number and catalog. To see the Facebook Login flow: Social Media → Settings →
Meta connection → Disconnect → Connect Meta, and log in with the Facebook test account:
________ / ________. Each permission's steps are in its own notes and screencast.
The app's customer accounts (to send a message or comment) must have a role on the app while it is in
standard access; use the Facebook account above or see the screencast.
```

---

## 6. Gap list (schedule before submitting)

Blocking: the permission is in the login config but has no feature. Build it, or take it out of the
config and the submission.

| # | Permission / feature | What is missing | Planned in |
|---|---|---|---|
| 1 | `read_insights` | No Facebook Page insights call or screen. | WS8 |
| 2 | `instagram_shopping_tag_products` | No product tagging in the composer; needs catalog picker + an approved Instagram Shop on the test account. | WS8 / WS6 |
| 3 | Human Agent | No `HUMAN_AGENT` tag on Messenger / Instagram sends; must be human-typed replies only, never AI. | WS8 |
| 4 | Instagram Public Content Access | Only use is hashtag search feeding the Comment queue (AI comment posted via browser extension): a policy risk. Needs a read-only hashtag view, or drop the feature from the config. | WS8 + owner decision |

Not blocking, but the text must stay narrow until built:

| # | Permission | What is missing |
|---|---|---|
| 5 | `pages_manage_engagement` / `instagram_manage_comments` | Reply only; no hide / delete comment (WS8). |
| 6 | `ads_management` | Boost, pause, audiences only; no campaign builder or auto-rules (WS4, branch `feat/meta360-c1-ads` has no commits). |
| 7 | `catalog_management` | One-way product sync, INR only; no product sets, WhatsApp product messages or order-in-chat (WS6, branch `feat/meta360-c2-commerce` has no commits). |

Compliance and setup gaps found on the way:

| # | Item |
|---|---|
| 8 | No deauthorize / data-deletion callback endpoint. Removing VentaIQ on Meta's side is only noticed by the token health check. Add `POST /api/webhooks/meta-deauthorize` (signed_request) → mark the connection disconnected and clear tokens. |
| 9 | "Disconnect" on the Meta connection clears the unified token but leaves the Page / Instagram / WhatsApp instance rows with their own (plain) tokens until each is deleted in its tab. The legal pages now say this truthfully; the better fix is to remove or encrypt those tokens on disconnect (PLAN WS1/WS5 leftovers). |
| 10 | `feat/meta-360` is not on master / prod: screencasts need it deployed (WS1 wizard not boot-tested, real Meta sign-in not tried; WS2 / WS3 also wait for a boot test). |
| 11 | `leadgen` must be added to the app's Page webhook subscription in the Meta dashboard (WS2 note). |
| 12 | `META_WEBHOOK_SIGNATURE_MODE` is `log`; set `enforce` before review so the security answer is true for Messenger / Instagram webhooks. |
| 13 | `03-meta-form-texts.md` still says "no data … used for advertising", processors "Google Gemini" only, and ventaiq.in URLs. Use section 3 / 4 of this file for the forms; update that file when the submission domain is fixed. |
| 14 | Reviewer login: OTP login is the default; the reviewer user needs a password login that works from outside India. |
| 15 | Frontend `tsc --noEmit` was not run for the legal page edits in this branch (laptop swap was over the 2 GB limit in CLAUDE.md); only a syntax check of the three files was done. Run it under the tsc lock at merge. |

---

## 7. Suggested submit order
1. Now (after `feat/meta-360` is deployed and boot-tested): 19, 20 (WhatsApp, texts already approved
   in wording) + 1, 2, 3, 4, 5, 6, 7, 8, 14, 15, 16, 17, 18, F2 (Pages + Instagram suite).
2. Same or next submission, once the test ad account has data: 9, 10, 11, 12, 13, 21.
3. After WS8: 22, 23, F1, F3 (or remove them from config `2478992035963463` so the login dialog does
   not ask clients for permissions without a feature: owner rule "no permission without a feature").
