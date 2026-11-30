# Meta App Review — VentaIQ (App ID 2186641002210322) — November 2026

Texts to paste into Meta App Review, one block per permission or feature.
Each block has: (1) how the app uses it, (2) the screencast script, (3) the Graph API calls that prove usage.
All UI labels below are the English strings from `frontend/src/i18n/app/*.ts`.

## Common facts (true for every permission)

- VentaIQ is a CRM for small businesses. A **business owner or admin of a VentaIQ workspace** connects the business's **own** Meta assets (Facebook Page, Instagram professional account, ad account, WhatsApp Business Account, product catalog, dataset).
- Connection is **Facebook Login for Business**, login configuration **2478992035963463**, opened by the **Connect Meta** button on **Social Media → Settings** (`/dashboard/social?tab=settings`, component `frontend/src/components/social/MetaBusinessConnect.tsx`, backend `backend/src/modules/social/accounts/meta-business-connection.service.ts`).
- After Meta's dialog, VentaIQ shows a **Choose what to connect** window. The owner ticks only the Pages, Instagram accounts, ad account, WhatsApp numbers, catalog and dataset VentaIQ should use, then clicks **Connect selected**.
- A brand-new WhatsApp number uses **WhatsApp Embedded Signup** (`frontend/src/components/whatsapp/MetaCloudConnectPanel.tsx`, button **Continue with Facebook**).
- Only owners and admins can connect or disconnect. The token is stored encrypted on the server and is never shown in the browser. **Disconnect** on the same card removes it.
- Data is used only to run the business's own CRM. VentaIQ does not sell, share or resell Meta data, and does not use one business's data for another business.
- Graph API base: `https://graph.facebook.com/v23.0`.

## Screencast opening (use at the start of every video)

1. Open `https://app.ventaiq.ai/login`.
2. Click **Use password instead**. Enter **Email** and **Password** (<TEST LOGIN>). Click **Sign In**.
3. In the left menu, click **Social Media** (`/dashboard/social`).
4. Click the **Settings** tab (`/dashboard/social?tab=settings`). The **Meta connection** card shows **Not connected**.
5. Click **Connect Meta**. The Facebook Login for Business popup opens.
6. Log in to Facebook with the test business admin. On the permission screen, keep every permission on (zoom on the permission named in this video). Pick the test business, Page, Instagram account, ad account, WhatsApp account and catalog. Click **Continue / Save**.
7. Back in VentaIQ, the **Choose what to connect** window lists the assets ("Signed in as <name>"). Tick the assets. Click **Connect selected**.
8. The toast **Meta connected.** appears. The card shows **Connected** and the business, Pages, Instagram, ad account, WhatsApp numbers, catalog and dataset.

Each block below says "Opening steps 1–8" and then continues.

---

## 1. pages_show_list

**How the app uses it**
The business owner connects their own Facebook Pages to VentaIQ. After Facebook Login, VentaIQ reads the list of Pages the owner manages. It shows them in the **Choose what to connect** window so the owner can tick which Pages to use. Without this list the owner cannot pick a Page. The picked Pages then power the inbox, comments, posting and lead forms for the business's own customers.

**Screencast**
1. Opening steps 1–6 (zoom on "pages_show_list" / "Show a list of the Pages you manage").
2. In **Choose what to connect**, point at the section **Facebook Pages and Instagram**: each Page shows its name and picture with the label "Facebook Page".
3. Tick one Page. Click **Connect selected**.
4. The card now lists the Page under **Facebook Pages and Instagram**.

**API calls**
- `GET /me/accounts?fields=id,name,access_token,picture{url},instagram_business_account{id,username,name}`
- `GET /debug_token` (to read which Pages were granted)

---

## 2. pages_messaging

**How the app uses it**
The business owner connects their own Facebook Page so Messenger chats from customers come into the VentaIQ **Realtime Inbox**. The team (or the business's AI assistant, when the owner turns it on) answers customer questions from there. VentaIQ also sends one private message to a person who commented on the Page's post, only after that comment. Messages are only sent in reply to people who wrote to the Page first, inside Meta's messaging window. This lets the business answer its own customers quickly from one inbox.

**Screencast**
1. Opening steps 1–8 (zoom on "pages_messaging").
2. From a second Facebook account, send a Messenger message to the test Page ("What is the price?").
3. In VentaIQ, click **Realtime Inbox** (`/dashboard/inbox`). The chat appears with the FB channel badge.
4. Open the chat, type a reply, press send.
5. Show the reply arriving in Messenger on the second account.
6. Optional: open **Social Media → Facebook** tab to show the Page with its **AI Mode** setting.

**API calls**
- `POST /me/messages` with the Page token (`backend/src/modules/messenger/services/messenger-graph.service.ts`)
- `POST /me/messages` with `recipient: { comment_id }` for the private reply to a commenter (`backend/src/modules/social/comments/social-comments.service.ts`)
- Webhook `messages` field on the Page (subscribed via `pages_manage_metadata`)

---

## 3. pages_manage_metadata

**How the app uses it**
When the owner connects their own Page, VentaIQ subscribes the app to that Page's webhooks. This is how new Messenger messages, comments on posts and lead form leads reach VentaIQ in real time. Without it the inbox and lead capture would not get new events. Nothing else about the Page settings is changed.

**Screencast**
1. Opening steps 1–8 (zoom on "pages_manage_metadata").
2. Point at the **Meta connected.** toast (no warning "lead form alerts are not on yet" means the Page webhook with `leadgen` was subscribed).
3. Send a Messenger message to the Page from a second account; show it arriving live in **Realtime Inbox** (`/dashboard/inbox`) without a refresh.

**API calls**
- `POST /{page-id}/subscribed_apps?subscribed_fields=messages,messaging_postbacks,message_echoes,…,feed,leadgen` (`meta-business-connection.service.ts` → `subscribePage`)

---

## 4. pages_read_engagement

**How the app uses it**
The owner connects their own Page. VentaIQ reads the Page's own posts and their basic engagement (likes, comments count) and the Page details. This fills the **Performance** and **Insights** tabs, so the owner sees which posts work. It also gets the Page access token used for the other Page features. Data is only shown to that business's team.

**Screencast**
1. Opening steps 1–8 (zoom on "pages_read_engagement").
2. Click the **Performance** tab on **Social Media** (`/dashboard/social?tab=performance`). Show the Page's posts with their numbers.
3. Click the **Insights** tab (`/dashboard/social?tab=insights`) and point at the Facebook Page row under **By account**.

**API calls**
- `GET /{page-id}/posts?fields=…` (`backend/src/modules/social/social-publisher.service.ts`, `social-comments.service.ts`)
- `GET /{page-id}?fields=access_token,id,name`

---

## 5. pages_read_user_content

**How the app uses it**
The owner connects their own Page. VentaIQ reads comments that customers leave on the Page's posts. They appear in the **Comments** tab, where the team replies or turns a buying question into a lead with **Make lead**. This helps the business answer every customer who asks a price or size under a post.

**Screencast**
1. Opening steps 1–8 (zoom on "pages_read_user_content").
2. From a second Facebook account, comment "Price please" on a Page post.
3. In VentaIQ click **Social Media → Comments** (`/dashboard/social?tab=comments`). The comment appears.
4. Click **Make lead**. The toast **Lead created.** appears. Click **Open lead**.

**API calls**
- `GET /{post-id}/comments` (`social-comments.service.ts`, backfill)
- Webhook `feed` field on the Page (new comments)

---

## 6. pages_manage_engagement

**How the app uses it**
In the **Comments** tab, the owner's team replies to customer comments on the business's own Page posts. They can also hide spam (**Hide**) or delete abuse (**Delete**, with a confirm). An AI draft can be made, but a person presses **Send** unless the owner turned on **Reply automatically to new enquiries**. This keeps the Page's comments answered and clean.

**Screencast**
1. Opening steps 1–8 (zoom on "pages_manage_engagement").
2. **Social Media → Comments** (`/dashboard/social?tab=comments`). Open the customer comment.
3. Choose **Public reply under the comment**, type a reply, click **Send**. Toast **Reply sent.**
4. Show the reply under the post on Facebook.
5. On another test comment click **Hide**; show it hidden on Facebook.

**API calls**
- `POST /{comment-id}/comments` (public reply)
- `POST /{comment-id}` with `is_hidden=true` (hide) (`backend/src/modules/social/meta-suite/social-engagement.service.ts`)
- `DELETE /{comment-id}` (delete)

---

## 7. pages_manage_posts

**How the app uses it**
The owner or their team writes posts for the business's own Facebook Page in VentaIQ. They pick a date in the calendar or click **Publish now**. VentaIQ publishes the text, photo or video to the Page at that time. Posts may need the owner's approval first. This lets a small business plan and publish its Page posts from one place.

**Screencast**
1. Opening steps 1–8 (zoom on "pages_manage_posts").
2. **Social Media → Calendar** (`/dashboard/social`). Click **New post**.
3. Pick the Facebook Page, write a **Caption**, add a photo.
4. Click **Publish now**. Toast "Publishing now — it will appear within a minute".
5. Open the Page on Facebook and show the new post.

**API calls**
- `POST /{page-id}/photos`, `POST /{page-id}/feed`, `POST /{page-id}/videos`, `POST /{page-id}/photo_stories` (`backend/src/modules/social/social-publisher.service.ts`)

---

## 8. read_insights

**How the app uses it**
The owner connects their own Page. VentaIQ reads the Page's insights (reach, views, followers, engagement) and post insights. They are shown on the **Insights** tab next to the Instagram numbers, with the best time to post. The owner uses this to plan better posts for their customers. Numbers are only shown to that business.

**Screencast**
1. Opening steps 1–8 (zoom on "read_insights").
2. **Social Media → Insights** (`/dashboard/social?tab=insights`). Title **Social Insights**.
3. Pick a range (for example 28 days). Click **Refresh from Meta**. Toast "Numbers are up to date".
4. Point at **Reach**, **Views**, **Followers**, **New followers** for the Facebook Page row.

**API calls**
- `GET /{page-id}/insights?metric=…&period=day` (`backend/src/modules/social/meta-suite/social-insights.service.ts`)
- `GET /{page-id}/posts?fields=…,insights.metric(post_impressions_unique,post_media_view)`

> Check: `read_insights` is **not** in the code's scope lists (`META_LOGIN_SCOPES`, `META_UNIFIED_SCOPES`). Make sure login configuration 2478992035963463 includes it, or the Page row shows the "permission read_insights" message.

---

## 9. instagram_basic

**How the app uses it**
The owner connects the Instagram professional account linked to their own Page. VentaIQ reads the account's ID, username, name and picture to show it in **Choose what to connect**. It also reads the account's own media list, so posts, comments and insights can be matched. This is the base for all Instagram features the business uses.

**Screencast**
1. Opening steps 1–6 (zoom on "instagram_basic").
2. In **Choose what to connect**, show the Instagram account under its Page ("<name> · Instagram").
3. Click **Connect selected**. The card lists it under **Instagram**.
4. Click the **Instagram** tab (`/dashboard/social?tab=instagram`): "Connected as @<user>".

**API calls**
- `GET /{page-id}?fields=instagram_business_account{id,username,name,profile_picture_url}`
- `GET /{ig-user-id}?fields=id,username,name` (`backend/src/modules/instagram/services/instagram-graph.service.ts`)
- `GET /{ig-user-id}/media?fields=caption,…`

---

## 10. instagram_manage_messages

**How the app uses it**
The owner connects their own Instagram professional account. Instagram Direct messages from customers come into the VentaIQ **Realtime Inbox**. The team, or the AI assistant when the owner turns it on, replies there. Replies only go to people who messaged the business first, inside Meta's window. This lets the business answer Instagram buyers in the same inbox as WhatsApp.

**Screencast**
1. Opening steps 1–8 (zoom on "instagram_manage_messages").
2. From a second Instagram account, send a DM to the business account.
3. **Realtime Inbox** (`/dashboard/inbox`): the chat appears with the IG badge.
4. Reply from VentaIQ. Show the reply in the Instagram app.

**API calls**
- `POST /me/messages` with the Page token for the Instagram account (`instagram-graph.service.ts`)
- Webhook `messages` (Instagram) via the Page subscription

---

## 11. instagram_manage_insights

**How the app uses it**
The owner connects their own Instagram professional account. Every day VentaIQ reads account insights (reach, views, followers) and insights of the account's own posts. The **Insights** tab shows them with the Facebook Page numbers and the top posts. The owner uses this to see which posts bring enquiries.

**Screencast**
1. Opening steps 1–8 (zoom on "instagram_manage_insights").
2. **Social Media → Insights** (`/dashboard/social?tab=insights`).
3. Click **Refresh from Meta**.
4. Point at the Instagram row under **By account**: **Reach**, **Views**, **Followers**; then the top posts list.

**API calls**
- `GET /{ig-user-id}/insights?metric=reach,views,…&metric_type=total_value&period=day`
- `GET /{ig-user-id}/insights?metric=follower_count`
- `GET /{ig-media-id}/insights?metric=…` (`backend/src/modules/instagram/services/instagram-insights.service.ts`)

---

## 12. instagram_shopping_tag_products

**How the app uses it**
The business owner has an approved Instagram shop for their own products. When they write an Instagram post in VentaIQ, the **Product tags (Instagram shop)** box checks the shop, lets them search their own catalog, and tag up to the allowed number of products. On publish the tags go on the post, so buyers can tap a product. If the shop is not approved, VentaIQ shows "Product tags are not available yet".

**Screencast**
1. Opening steps 1–8 (zoom on "instagram_shopping_tag_products"; the test Instagram account must have an approved shop and catalog).
2. **Social Media → Calendar** → **New post**. Pick the Instagram account, add a photo and a **Caption**.
3. In **Product tags (Instagram shop)** ("Checking your Instagram shop…"), type in **Search a product in your shop**, pick a product ("From your catalog").
4. Click **Publish now**.
5. Open the post on Instagram and tap the product tag.

**API calls**
- `GET /{ig-user-id}?fields=username,shopping_product_tag_eligibility`
- `GET /{ig-user-id}/available_catalogs?fields=catalog_id,catalog_name,shop_name,product_count`
- `GET /{ig-user-id}/catalog_product_search?catalog_id=…&q=…` (`backend/src/modules/social/meta-suite/social-shopping.service.ts`)
- `POST /{ig-user-id}/media` with `product_tags=[…]`, then `POST /{ig-user-id}/media_publish` (`social-publisher.service.ts`)

> Check: this permission is **not** in the code's scope lists. Make sure login configuration 2478992035963463 includes it. Publishing to Instagram also needs `instagram_content_publish` (not in this submission).

---

## 13. Instagram Public Content Access (feature)

**How the app uses it**
On the **Discover** tab, the business owner looks up a hashtag of their trade (for example "granite") or a public business account. VentaIQ shows the top public posts with likes and comments, and can draft the business's own post on that subject. It only reads public posts; nothing is posted or commented from this page. It stays within Instagram's 30 hashtags per week. The **Comment queue** tab uses the same hashtag search to list posts a team member may comment on by hand.

**Screencast**
1. Opening steps 1–8.
2. **Social Media → Discover** (`/dashboard/social?tab=discover`). Title **Hashtags and public accounts**.
3. Choose **Hashtag**, type `granite` in **Hashtag**, click **Search**. Top posts appear.
4. Choose **Public account**, type a public business username in **Instagram username or profile link**, click **Search**. Followers and recent posts appear.

**API calls**
- `GET /ig_hashtag_search?user_id={ig-user-id}&q={tag}` (`backend/src/modules/social/meta-suite/social-discovery.service.ts`, `comment-assist/comment-assist.service.ts`)
- `GET /{hashtag-id}/top_media?user_id={ig-user-id}&fields=…`
- `GET /{ig-user-id}?fields=business_discovery.username({name}){…}` (Discover, `social-competitors.service.ts`)

---

## 14. pages_manage_ads

**How the app uses it**
The owner uses their own Page in ads made in VentaIQ. VentaIQ lists the Page's lead forms and, when the owner asks, creates a new instant form on the Page (**Create form**). Ads made in **Meta Ads → Ads manager** and **Boost as Meta ad** run with the Page as the advertiser. Leads from those forms come into the CRM for the business to call.

**Screencast**
1. Opening steps 1–8 (zoom on "pages_manage_ads").
2. Left menu **Meta Ads** (`/dashboard/meta-ads`). Click **Ads manager**.
3. Under **Create campaign**, click **New campaign**.
4. In the wizard, at **Lead form**, click **Make a new form**, enter **Form name**, tick **Ask city**, click **Create form**. Toast **Form created**.
5. Show the new form in Meta's Instant Forms list for the Page.

**API calls**
- `GET /{page-id}/leadgen_forms?fields=id,name,status` (`backend/src/modules/meta-ads/meta-ads-graph.client.ts`)
- `POST /{page-id}/leadgen_forms` (`backend/src/modules/meta-ads-manager/meta-campaign-builder.service.ts`)

---

## 15. leads_retrieval

**How the app uses it**
The business runs lead form ads on its own Page. When a person fills the form, Meta sends a webhook and VentaIQ reads that lead's answers. The lead is created in **Leads & Pipeline** with the ad, ad set and form it came from, and the team is told to call or WhatsApp them. **Sync now** also pulls leads the webhook missed. The data is used only by that business to contact the person who asked.

**Screencast**
1. Opening steps 1–8 (zoom on "leads_retrieval").
2. In a new tab open Meta's Lead Ads Testing Tool, pick the test Page and form, click **Create lead**.
3. In VentaIQ click **Leads & Pipeline** (`/dashboard/leads`). The new lead appears with its name, phone and source.
4. Open **Settings → Meta Ads** (`/dashboard/settings/meta-ads`), click **Sync now**: toast **Sync complete** ("Leads fetched …, matched …").
5. Under **Lead forms**, show the form with "{n} leads · {matched} in CRM".

**API calls**
- `GET /{leadgen-id}?fields=created_time,id,ad_id,ad_name,campaign_id,campaign_name,adset_id,adset_name,form_id,field_data,platform,is_organic` (`backend/src/modules/meta-leadgen/meta-leadgen.service.ts`)
- `GET /{form-id}/leads?filtering=…` (`meta-ads-graph.client.ts`)
- Webhook `leadgen` on the Page

---

## 16. ads_read

**How the app uses it**
The owner connects their own ad account. VentaIQ reads spend, results and leads per campaign, ad set and ad. The **Meta Ads → Results** tab joins this with the CRM, so the owner sees cost per lead, cost per visit and cost per sale for their own ads. A daily check warns when cost per lead is too high.

**Screencast**
1. Opening steps 1–8 (zoom on "ads_read"; pick the ad account in **Ad account**).
2. **Settings → Meta Ads** (`/dashboard/settings/meta-ads`): click **Test connection** (**Connection OK**), then **Sync now**.
3. Left menu **Meta Ads** (`/dashboard/meta-ads`), tab **Results**. Show **Spend**, **Leads**, **By campaign**.

**API calls**
- `GET /act_{id}/insights?level=ad&fields=spend,impressions,clicks,actions,…&time_increment=1` (`meta-ads-graph.client.ts`)
- `GET /act_{id}/ads?fields=…` (`backend/src/modules/meta-ads/meta-cpl-alerts.service.ts`)
- `GET /act_{id}?fields=name,currency,account_status`

---

## 17. ads_management

**How the app uses it**
The owner manages ads on their own ad account from VentaIQ. They build a click-to-WhatsApp or lead form campaign from their products (**New campaign**); it is sent to Meta **paused** and starts only when they click **Publish and start**. They can pause an ad or change a daily budget, and every change is in the **Change log** with undo. VentaIQ also makes custom audiences from the business's own CRM (for example to keep existing buyers out of ads) and can **Boost as Meta ad** a post.

**Screencast**
1. Opening steps 1–8 (zoom on "ads_management").
2. **Meta Ads → Ads manager** (`/dashboard/meta-ads`). Click **New campaign**.
3. Pick a product and photo, set **Audience** and budget, click **Save draft** (toast **Draft saved**).
4. Click **Send to Meta, paused**. Show the paused campaign in Meta Ads Manager.
5. Under **Live campaigns**, click **Pause** on a test ad; show **Change log**.

**API calls**
- `POST /act_{id}/campaigns`, `POST /act_{id}/adsets`, `POST /act_{id}/adcreatives`, `POST /act_{id}/ads`, `POST /act_{id}/advideos` (`meta-campaign-builder.service.ts`)
- `GET /act_{id}/generatepreviews`, `GET /{ad-id}/previews`, `GET /search?type=adgeolocation`
- `POST /{object-id}` with `status` or `daily_budget` (`backend/src/modules/meta-ads-manager/meta-ad-changes.service.ts`)
- `POST /act_{id}/customaudiences`, `POST /{audience-id}/usersreplace` (`backend/src/modules/meta-ads/meta-audiences.service.ts`)
- Boost: same create calls in `backend/src/modules/social/growth/social-boost.service.ts`

---

## 18. Marketing API Access Tier (Ads Management Standard Access)

**How the app uses it**
Many small businesses each connect their own ad account to VentaIQ. Every hour VentaIQ syncs spend and leads, and owners create, pause and budget their own campaigns from the app. Standard access gives the rate limits needed to do this for many business ad accounts reliably. The calls are the same ones listed under `ads_read` and `ads_management`.

**Screencast**
Same as `ads_read` and `ads_management`. Also show **Settings → Meta Ads** → **Enable automatic sync** ("Hourly scanner syncs when due").

**API calls**
All calls under 16 and 17.

---

## 19. catalog_management

**How the app uses it**
The owner keeps their own products (photo, price, description) in VentaIQ. With **Sync products**, VentaIQ sends them every day to the business's own Meta catalog and makes one product set per category. The catalog is used for the business's catalog ads, Instagram product tags and the WhatsApp catalog (**Connect catalog**). Only that business's products go into its catalog.

**Screencast**
1. Opening steps 1–8 (zoom on "catalog_management"; pick a catalog under **Product catalog**).
2. **Settings → Meta Ads** (`/dashboard/settings/meta-ads`). Section **Meta product catalog**.
3. Turn on **Sync products**, click **Sync now**. Show "{synced} of {total} products on Meta".
4. Open Commerce Manager and show the products and product sets.
5. Section **WhatsApp catalog and orders**: click **Connect catalog**.

**API calls**
- `POST /{business-id}/owned_product_catalogs` (create when none)
- `POST /{catalog-id}/items_batch`, `POST /{catalog-id}/product_sets` (`backend/src/modules/meta-ads/meta-catalog.service.ts`)
- `POST /{waba-id}/product_catalogs` (`backend/src/modules/commerce/whatsapp-commerce.service.ts`)

---

## 20. business_management

**How the app uses it**
The owner signs in with Facebook Login for Business. VentaIQ reads the owner's businesses and the assets inside them: ad accounts, WhatsApp Business Accounts, product catalogs and datasets. They are listed in **Choose what to connect** so the owner picks which to use. VentaIQ also creates a catalog in the owner's business when they have none. No assets of other businesses are read.

**Screencast**
1. Opening steps 1–6 (zoom on "business_management").
2. In **Choose what to connect**, point at **Ad account**, **WhatsApp numbers**, **Product catalog**, **Dataset (pixel)** lists.
3. Click **Connect selected**. The card shows **Business:** <name>.

**API calls**
- `GET /me/businesses?fields=id,name`
- `GET /{business-id}/owned_ad_accounts`, `/client_ad_accounts`, `/owned_whatsapp_business_accounts`, `/client_whatsapp_business_accounts`, `/owned_product_catalogs`, `/client_product_catalogs`, `/adspixels`, `/owned_pixels` (`meta-business-connection.service.ts`)

---

## 21. whatsapp_business_management

**How the app uses it**
The owner connects their own WhatsApp Business Account, either from the Meta sign-in or a new number with Embedded Signup. VentaIQ registers the number, subscribes the app to the account's webhooks, and reads and syncs the account's message templates. The team then picks an approved template with **Send template** in the inbox when the 24-hour window is closed. VentaIQ also links the account's dataset for Conversions API and the catalog for WhatsApp shopping.

**Screencast**
1. `https://app.ventaiq.ai/login` → **Sign In** (<TEST LOGIN>).
2. **Social Media → WhatsApp numbers** tab (`/dashboard/social?tab=whatsapp`). Click **Connect Number**.
3. Choose **WhatsApp Cloud API**. Click **Continue with Facebook**.
4. In Meta's Embedded Signup, pick the business and WABA, add or pick the number, verify, and grant permissions (zoom on "whatsapp_business_management").
5. The number appears under **Numbers** with **Connected**.
6. **Realtime Inbox** (`/dashboard/inbox`): open a chat on that number older than 24 h, click **Send template**, pick an approved template, send.

**API calls**
- `POST /{phone-number-id}/register`, `POST /{waba-id}/subscribed_apps` (`backend/src/modules/evolution/providers/meta-cloud-api.client.ts`)
- `GET /{waba-id}/message_templates?fields=id,name,language,status,category,components,…`
- `POST /{waba-id}/message_templates` (new template; today only over MCP `create_meta_template`)
- `GET /{waba-id}?fields=id,name,phone_numbers{id,display_phone_number,verified_name}`
- `GET|POST /{waba-id}/dataset` (Conversions API **Find WhatsApp dataset**)

---

## 22. whatsapp_business_messaging

**How the app uses it**
After the owner connects their own WhatsApp number, customers who message the business appear in the **Realtime Inbox**. The team (or the business's AI assistant, if the owner turns it on) replies with text, photos, product details and documents. Outside the 24-hour window only approved templates are sent. This is the main way the business talks to its own customers.

**Screencast**
1. Steps 1–5 of block 21 (zoom on "whatsapp_business_messaging").
2. From a test phone, send "Hi" to the business number.
3. **Realtime Inbox** (`/dashboard/inbox`): the chat appears. Reply with text and a photo.
4. Show both arriving on the test phone.

**API calls**
- `POST /{phone-number-id}/messages`
- `POST /{phone-number-id}/media` (`meta-cloud-api.client.ts`)
- Webhook `messages` on the WABA

---

## 23. public_profile

**How the app uses it**
When the owner signs in with Facebook, VentaIQ reads their Facebook user ID and name. It shows "Signed in as <name>" in **Choose what to connect** so the owner knows which Facebook account gave access. The ID is saved with the connection to show who connected it. Nothing else is read from the profile.

**Screencast**
1. Opening steps 1–6.
2. Zoom on the line "Signed in as <name>. Tick what VentaIQ should work with."

**API calls**
- `GET /me?fields=id,name` (`meta-business-connection.service.ts`)

---

## 24. Business Asset User Profile Access (feature)

**How the app uses it**
When a customer messages the business's own Facebook Page, VentaIQ reads that person's first and last name for the Page-scoped ID. The chat in the **Realtime Inbox** then shows the customer's name instead of a number. This helps the team greet and recognise their own customers. The name is only stored in that business's CRM.

**Screencast**
1. Opening steps 1–8.
2. From a second Facebook account, message the Page.
3. **Realtime Inbox** (`/dashboard/inbox`): the chat title shows the sender's real name (not "Messenger User …").

**API calls**
- `GET /{psid}?fields=first_name,last_name,profile_pic` (`messenger-graph.service.ts` → `getUserProfile`, called from `messenger-webhook.service.ts`)

> Note: Instagram senders are not looked up today; only Messenger uses this.

---

## 25. Human Agent (feature)

**How the app uses it**
Customers sometimes write to the business's own Page or Instagram account and need a human answer later, for example a price from the factory. Inside 24 hours anyone may reply. From 24 hours to 7 days, VentaIQ lets **only a person** on the team reply from the **Realtime Inbox**, and sends it with the `HUMAN_AGENT` tag. The AI and automatic follow-ups never use this tag. After 7 days sending is blocked with a clear reason.

**Screencast**
1. Opening steps 1–8 (zoom on Messenger and Instagram permissions).
2. **Realtime Inbox** (`/dashboard/inbox`): open a Messenger chat whose last customer message is older than 24 hours (prepare it the day before).
3. A team member types a reply and sends it. Show it arriving in Messenger.
4. Explain on screen: automatic messages in this chat are blocked; only this person's reply goes out, tagged Human Agent.

**API calls**
- `POST /me/messages` with `messaging_type=MESSAGE_TAG&tag=HUMAN_AGENT` (`backend/src/shared/utils/meta-dm-window.util.ts`, used in `backend/src/modules/evolution/queues/outbound-messages.processor.ts`)

---

## Reviewer instructions (paste into "App verification details")

VentaIQ is a CRM. A business owner connects their own Meta assets once, then uses them from the web app.

Test login: <TEST LOGIN> (email + password). Test Facebook user: <TEST FB USER> (admin of test business <TEST BUSINESS>, Page <TEST PAGE>, Instagram <TEST IG>, ad account <TEST AD ACCOUNT>, WhatsApp number <TEST WA NUMBER>, catalog <TEST CATALOG>).

1. Open `https://app.ventaiq.ai/login`. Click **Use password instead**. Enter **Email** and **Password** from <TEST LOGIN>. Click **Sign In**.
2. Connect Meta: left menu **Social Media** → tab **Settings** (`/dashboard/social?tab=settings`). On the **Meta connection** card click **Connect Meta**. Log in with <TEST FB USER>, allow all permissions, pick the test assets. In **Choose what to connect** tick everything, click **Connect selected**. You see **Meta connected.**
3. Messenger + Instagram DMs (pages_messaging, instagram_manage_messages, Business Asset User Profile Access, Human Agent): send a message to <TEST PAGE> or <TEST IG> from any account. Open **Realtime Inbox** (`/dashboard/inbox`). The chat shows the sender's name. Reply from there.
4. Page posts (pages_manage_posts): **Social Media → Calendar** → **New post** → pick the Page → **Caption** → **Publish now**.
5. Instagram product tags (instagram_shopping_tag_products, instagram_basic): **New post** → pick <TEST IG> → photo → **Product tags (Instagram shop)** → **Search a product in your shop** → pick → **Publish now**.
6. Comments (pages_read_user_content, pages_manage_engagement): comment on a Page post. **Social Media → Comments**. Click **Reply**, type, **Send**. Try **Hide** and **Make lead**.
7. Insights (read_insights, instagram_manage_insights, pages_read_engagement): **Social Media → Insights** → **Refresh from Meta**. Also **Performance**.
8. Public content (Instagram Public Content Access): **Social Media → Discover** → **Hashtag** → `granite` → **Search**; then **Public account** → a public business username → **Search**.
9. Ads results (ads_read): **Settings → Meta Ads** (`/dashboard/settings/meta-ads`) → **Test connection** → **Sync now**. Then left menu **Meta Ads** → **Results**.
10. Ads management (ads_management, pages_manage_ads, Marketing API Access Tier): **Meta Ads** → **Ads manager** → **New campaign**. Under **Lead form** use **Make a new form** → **Create form**. **Save draft** → **Send to Meta, paused**. Under **Live campaigns**, **Pause**. A post can also be boosted: **Social Media → Posts** → post menu **Boost as Meta ad** → **Create paused**.
11. Lead ads (leads_retrieval): use Meta's Lead Ads Testing Tool on <TEST PAGE>. The lead appears in **Leads & Pipeline** (`/dashboard/leads`). **Settings → Meta Ads** → **Lead forms** shows the count.
12. Catalog (catalog_management, business_management): **Settings → Meta Ads** → **Meta product catalog** → **Sync products** → **Sync now**. **WhatsApp catalog and orders** → **Connect catalog**.
13. WhatsApp (whatsapp_business_management, whatsapp_business_messaging): **Social Media → WhatsApp numbers** → **Connect Number** → **WhatsApp Cloud API** → **Continue with Facebook** → finish Embedded Signup. Message <TEST WA NUMBER> from a phone; reply in **Realtime Inbox**. For a chat older than 24 h use **Send template**.
14. To remove access: **Social Media → Settings** → **Meta connection** → **Disconnect**.

---

## Gaps and checks found while writing this (fix before submitting)

1. **read_insights** and **instagram_shopping_tag_products** are used in code but are not in `META_UNIFIED_SCOPES` (`backend/src/modules/meta-connection/meta-discovery.util.ts`) or `META_LOGIN_SCOPES` (`backend/src/modules/social/accounts/meta-connect.service.ts`). The real grant comes from login configuration 2478992035963463, so add both there. Also add them to `META_UNIFIED_SCOPES` so the "Some permissions were not given" warning covers them.
2. The code also uses **instagram_content_publish** (Instagram posting), **instagram_manage_comments** (Instagram comment replies, mentions) and **whatsapp_business_manage_events** (WhatsApp dataset for Conversions API). They are not in this 25-item list. If they are not already approved, Instagram posting, Instagram comment replies and the WhatsApp dataset will fail for outside businesses. The block 12 screencast also needs Instagram posting to work.
3. **WhatsApp template creation has no web screen.** `POST /{waba-id}/message_templates` is reachable only over MCP (`create_meta_template`). The repo rule says every feature needs a web control. Add a template screen before recording block 21, or record only the template list and **Send template**.
4. **Business Asset User Profile Access** covers Messenger only. Instagram senders get no profile lookup.
5. **Marketing API Access Tier** is not a separate feature. It is the rate tier for the calls in blocks 16 and 17.

No permission in the list is without a built feature.
