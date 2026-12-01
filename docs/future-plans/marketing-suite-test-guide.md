# Marketing suite — how to test (Social Media, AI planner, Website)

Run this on local or staging. LinkedIn and YouTube are in section 3b.

## 1. Setup (about 5 minutes)

1. Check out the branch and install dependencies (`npm ci` in `backend/` and `frontend/`).
2. Run the migrations: `cd backend && npm run db:migrate`. This applies `0166_social_posts`, `0167_social_content_engine`, `0168_sites`, `0169_marketing_videos`, `0174_social_accounts`, `0175_social_oauth_apps`, `0196_marketing_growth`, `0197_social_weekly_briefs`, `0198_marketing_offers`, `0199_social_inbox_insights` and `0200_marketing_review_requests`.
   - Postgres needs the `vector` extension. The docker-compose `pgvector/pgvector:pg16` image already has it.
   - **Staging databases that already ran 0167:** that migration was changed before release (the post embedding is now 256 dimensions with an HNSW index). The migrator records it as applied and won't re-run it, so run this by hand once:
     ```sql
     ALTER TABLE social_posts ALTER COLUMN embedding TYPE vector(256) USING NULL::vector(256);
     CREATE INDEX IF NOT EXISTS social_posts_embedding_hnsw_idx ON social_posts USING hnsw (embedding vector_cosine_ops) WHERE embedding IS NOT NULL;
     ```
3. Start the backend (`npm run start:dev`) and the frontend (`npm run dev`) as usual. Background workers must be **on** (don't set `DISABLE_BACKGROUND_WORKERS=true`), otherwise scheduled posts never publish and planner runs never start.
4. Log in as an **owner**. To test the approval flow, also use a **manager or agent** who has been given *Manage marketing* on the Team page.

You'll see three new or relevant items in the sidebar: **Marketing Materials** (existing), **Social Media** and **Website**.

### What works without extra setup and what doesn't

| Feature | Works out of the box | Needs |
|---|---|---|
| Website: create, edit, preview, publish, live site, contact form → lead, visitor stats | ✅ | — |
| Social: compose, calendar, approvals, scheduling | ✅ | A connected Facebook Page (Messenger settings) or Instagram account to pick as the target |
| Social: **actually posting** to Facebook/Instagram | ❌ until Meta approves | Meta App Review for `pages_manage_posts`, `pages_read_engagement`, `instagram_business_content_publish`, then reconnect the accounts. Until then a post fails with a clear "reconnect with permission …" message — that failure is expected. |
| AI planner, "Write with AI", website copy by AI | ✅ if the org's AI provider is configured (AI Orchestration → AI settings) | An org with no AI key still gets a website (template text); AI drafting shows an error |
| Website on its own subdomain (`name.yourdomain`) | Served at `/site/{name}` on the app domain until configured | `NEXT_PUBLIC_SITES_ROOT_DOMAIN`, wildcard DNS and a TLS certificate |

**Tip for a good demo:** before testing, fill in the business profile (AI Orchestration → Business identity), add 4–10 products with photos, 2–3 testimonials and a few photos in Marketing Materials. Everything the AI and the website show comes from this data.

## 2. Website (the most demo-ready part)

1. **Website → Create my website.** Pick a theme and keep "Write the text with AI" on.
   - Expected: within a few seconds you get Home, Products (or **Services** if most items are services), About and Contact pages, filled from your data. If AI isn't set up, a message says template text was used.
2. **Details tab:** check the WhatsApp number, add phone, email, hours and a Google Maps link, then save. Try address `www` — it is refused as reserved.
3. **Pages tab:** edit the hero heading, move a section up or down, add a "FAQ" section, then **Save page**. The status changes to show unsaved or unpublished changes.
4. **Preview:** opens your draft in a new tab with a "Preview" bar. Nothing is public yet.
5. **Publish** (owner/admin only; a manager sees "the owner or an admin publishes"). The live link appears at the top. Open it:
   - every button opens WhatsApp, a call or the contact form;
   - products show their prices, and a price change appears on the live site after the nightly refresh or the next publish;
   - check on a phone: there should be no sideways scrolling.
6. **Contact form** on the live site: submit a name, phone and message.
   - Expected: a new lead with source **Website** in Leads, with the message and page saved on it, linked to a chat for that phone.
   - Submitting the same phone again doesn't create a duplicate. More than 5 messages in 10 minutes from one visitor is blocked.
7. **Visitors tab:** visit a few pages and click WhatsApp. Counts appear within about 5 minutes (they are batched).
8. **SEO checks** on the live site: view the page source for the title, description and JSON-LD, and open `/site/{name}/sitemap.xml` and `/site/{name}/robots.txt`.
9. **Take offline:** the live link shows "not found" within about a minute.

## 2b. Website styles and layouts

1. **Website → Design:** pick one of the 10 styles (the font is named under each). Preview: the whole site changes font, colours, shapes and section layouts. For stone, try **Luxe**, **Studio** or **Industrial**.
2. **Website → Pages → a section → Layout:** "Style's choice" follows the style; pick e.g. "Full-screen photo" for the hero or "Mosaic" for the gallery to fix it.
3. On the live site, tap a gallery photo: it opens large, with ‹ › to move between photos.
4. **Website → Design:** the style that suits the business is marked "Suggested" (Luxe for stone). Enter the logo link and click **Use colours from my logo**: the brand and accent colours fill in from the logo. Save design to apply. A new website starts with the suggested style and logo colours on its own.
5. **Website → Pages → Home → Add sections for my industry.** For stone: "Where our stone goes", "How it works" and a Stone | Finish | Thickness | Sizes table with your products. Fill in finishes and sizes (blank cells show "Ask us"), pick photos for the uses, add a **Project portfolio** section with your projects' photos, then **Save page** and Preview. Try the Luxe style: the steps become a timeline and projects alternate left and right.
6. **Website → Pages → Home → Edit on the page** (save the form first if it has changes). The page opens full screen as visitors see it. Click the banner and change the heading on the right: the page updates as you type. Drag "Highlights" or "Project portfolio" from the left onto the page, drag sections up or down, switch to phone width at the top, then **Save page**. Publish from the Website screen as usual.
7. **Website → Design → AI art direction → Suggest a design.** Read the proposed style and section order, then **Apply this design** and Preview: the style changes at once, and photos are cropped around what matters in them. Publish to make the new section order live. Without an AI key it still works, marked "By rules".

## 2c. Check an existing website (G7.1–G7.6)

1. **Website → Check a website.** Paste the business's own website (e.g. their WordPress site) and, optionally, 1–3 competitors. Click **Check my website**.
2. About a minute later: a score out of 100, then what to fix first, what to fix next and what is good to fix, each with how to fix it and example pages. It also says if the WhatsApp number, PIN code, business name or products from VentaIQ are missing from the site, and which customer questions the site never answers.
3. **Speed on a phone** comes from Google; if it says "not measured this time", run the check again later.
4. Earlier checks stay on the right, so the owner can fix things and check again to see the score rise. Up to 10 checks a day.
5. **Write my fixes** (G7.2), under the result:
   - **Page titles and search descriptions:** new text for the home page and each flagged page, with what is there now. Good text says "fine as it is". No two pages get the same text.
   - **Answers to what customers ask:** answered only from VentaIQ facts. Anything else says "Fill in" and what to write.
   - **WhatsApp button:** paste the code on a test page and tap it. WhatsApp opens with the ref, and the chat later shows in **Social → Performance** as "Your own website".
   - **Business info for Google:** check the name, phone and address are right.
   - **Photo descriptions** and **product page outlines**, where the check found them.
   - **Download for my web person** saves an HTML file with everything. **Share on WhatsApp** opens a short summary.
   - With no AI set up, you get plain drafts and a note saying so.
   - A check made before G7.2 asks you to run it again.
6. **Make these changes on my website** (G7.3), as the owner. Use a **test** WordPress site with Rank Math, or a Shopify development store, never a customer's live site:
   - **WordPress:** create an Application Password (Users → Profile), then connect. A wrong password is refused. The badge shows "WordPress · Rank Math".
   - **Shopify:** create a custom app with `write_products`, `write_content` and `write_files`, then paste the shop address and token. A token missing a permission is refused and the missing one is named.
   - **Show the changes:** each one shows what is there now and the new text. Pages or photos it can't change are under "Paste these yourself", with the reason.
   - Untick one and click **Make N changes**. View the page source on the site: the new title and description are there.
   - **Undo** one: the old text is back. Change a field on the site yourself, then Undo that change: it refuses and leaves your edit alone.
   - **As an agent or manager:** you can see the changes but not connect, approve or undo.
   - Revoke the application password in WordPress, then click **Check the website again**: the connection shows "Needs reconnecting".
7. **Website → Google search** (G7.4), as the owner, with a Google account that has the test website verified in Search Console. The server needs the Google app keys (see the roadmap):
   - **Connect Google Search Console** → Google sign-in (read-only) → back on the page: "Google connected. Now choose your website." The checked website is offered first; unverified sites aren't listed.
   - **Use this website:** after a few seconds, the 28-day numbers against the 28 before, the 90-day chart (hover a day), and the top searches and pages. A brand-new site may say Google has no numbers yet.
   - **Seen on Google, but few people click → Write a better title:** shows what people search, the current title and a new one. With the WordPress/Shopify site connected (step 6), **Make this change on my website**, check the page source, then **Undo**.
   - **As an agent or manager:** you can see the numbers but not connect, disconnect or change the website.
   - On Monday the brief mentions Google visits. A sharp drop sends a notification once a week.
   - **Disconnect:** the numbers are gone, and in your Google account (Security → Third-party access) VentaIQ's access is removed.
8. **Website → Button & form for my website** (G7.5), as the owner:
   - **Your website** is filled in from the last check. Set the button text, corner and language, then **Save**. The preview shows the button and form. Send the form in the preview: you see "Thank you", and no lead is created.
   - **Copy the script line** into a test website (the WordPress, Shopify, Wix and Squarespace steps are on the page). Open that website, then this page shows "On your website".
   - **On the website, from a phone:**
     - Tap the WhatsApp button: WhatsApp opens with the ref.
     - Send the form: the lead appears with source "Own website", the message, and the page it was sent from. Social → Performance shows it under "Your own website".
     - The same form copied to another website is refused. Sending 6 in 10 minutes is refused.
   - **Switch the form off:** within a few minutes it disappears from the website.
   - **Weekly check:** leave it on. On Monday, a note lists only what got worse (e.g. remove a page's title on the test site). The history shows those checks as "weekly".
   - **As an agent or manager:** you can see the page but not change it.
9. **Website → Import my website** (G7.6), as the owner, with a test website you own:
   - **Check it's mine:** confirmed straight away if its WordPress/Shopify is connected, it's in your Search Console, or VentaIQ's button is on it. Otherwise copy the verification tag into its home page `<head>` and **Check again**.
   - **Import my website** only works after ticking the consent box. A minute or two later you see each old page and where it went, and how many photos were copied.
   - **Open the editor:** the home page has the old heading, intro and first photo as the banner, then the old sections (lists, photo galleries, questions). The pages keep their old Google titles. The **live** site hasn't changed.
   - **Let AI style it** opens the Design tab, then publish when happy.
   - **Undo import:** the drafts are back as before. Added pages are gone, unless you published them.
   - **As an agent or manager:** you can see the last import but not start or undo one.

## 3. Social media

1. **Social Media → New post.** Pick accounts, write a caption, choose photos from Marketing Materials, and leave the time empty or pick one.
   - Instagram + PNG photo → warning: Instagram only accepts JPEG. Uploads in Marketing Materials are converted to JPEG.
2. **As a manager:** "Send for approval". The owner gets a notification, and the post shows in **Posts → Needs approval** with Approve / Request changes buttons.
3. **As the owner:** approve it. It moves to Scheduled and appears on the **Calendar**.
4. At its time (the worker checks every minute) it publishes, or fails with the permission message until Meta approval (see above). **Retry failed accounts** resends only the accounts that failed.
5. **Settings tab** (owner/admin): turn "Require approval" off, and managers' posts go straight to the schedule.

## 3b. LinkedIn and YouTube

**Setup, either way:**
- **No server keys needed:** in Social Media → Settings, open the LinkedIn or YouTube guide, follow the steps to create your own app, paste the Client ID and Secret, and click **Check & save keys**. A wrong secret is refused right there. Then click Connect.
- **Or once per server:** set `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` and/or `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` in the backend env. Register these redirect URLs in the LinkedIn app and the Google OAuth client:
`{API_PUBLIC_URL or BACKEND_URL}/api/social/oauth/linkedin/callback` and `…/youtube/callback`. Use a **test** LinkedIn profile or page and a **test** YouTube channel. While the Google project is in "Testing", add your Google account as a test user.

1. **Social Media → Settings → Connect LinkedIn.** Sign in and allow access. You return to Settings with "LinkedIn connected".
   - With self-serve scopes you see your personal profile. With `w_organization_social` added to `LINKEDIN_SCOPES` (after LinkedIn approval), every company page you administer also appears.
   - Cancel the sign-in once: the page says it was cancelled.
2. **Connect YouTube** the same way. The channel appears with its handle.
3. **New post → LinkedIn:** text only, then with 2 photos, then with a video from the Videos tab. Each appears on LinkedIn with a working "View" link. A `#hashtag` becomes a real hashtag.
4. **Videos tab → make a 9:16 video → Use in a post → pick YouTube.** The composer shows the YouTube title (the first line). Publish: the video uploads as a Short (it stays **private** until Google audits the project).
   - YouTube with a photo instead of a video is refused while composing.
   - After `YOUTUBE_DAILY_UPLOAD_LIMIT` uploads in a day (default 6), further uploads fail with "YouTube daily limit reached" — expected.
5. **Disconnect** an account in Settings: it disappears from the composer, and scheduled posts to it fail with "not connected".
6. **Expiry:** LinkedIn sign-ins last about 60 days. Owners get a notification a week before and the account shows "expires in Nd"; after that it shows "expired — reconnect".

## 3c. Which posts bring enquiries and sales (tracked WhatsApp links)

1. **Social Media → Settings:** "Add a WhatsApp chat link to every post" is on by default. Set the WhatsApp number for post links, or leave it empty to use the website's WhatsApp or the connected WhatsApp number. A number without a country code is refused.
2. Publish a post to Facebook. The published text ends with "Chat with us on WhatsApp: …/api/r/ABCDE". On Instagram it ends with "WhatsApp us on +91 … and mention ref ABCDE" instead.
3. Open the link on a phone. WhatsApp opens with a ready message ending "(ref ABCDE)". Send it from a number that isn't a lead yet.
4. **Social Media → Performance:** within a minute the post shows 1 link click and 1 enquiry. Move that lead to a **Won** stage with a deal value, and the post shows 1 won deal and the revenue.
5. The website's WhatsApp buttons carry the site's ref too. Chats from them, plus contact-form leads, show in the Website line.
6. Composer → switch off "Add WhatsApp chat link" for one post: it publishes without the line.

## 3d. Account check, weekly brief and the planner learning

1. **Social Media → Performance:** the **Account check** shows a score and the things to fix (e.g. "No AI key is set", "Only 2 photos in Marketing Materials"). Each has a **Fix** button that opens the right page. Fix one and reload: it disappears and the score goes up.
2. **Weekly brief:** empty until there's activity. As owner, click **Refresh**:
   - with the AI set up, you get a short brief in the planner's language ("what worked / what to improve / do this week") using only the real numbers;
   - without AI it says "plain summary (AI unavailable)".
   A second Refresh within 10 minutes returns the same brief. Managers see the brief but no Refresh button.
3. Every Monday morning (about 08:45 IST) owners and admins get a "Your weekly marketing brief" notification. Background workers must be on.
4. **AI planner tab → "Learning from your results":** until about 6 posts with WhatsApp links it says it's still learning. After that it shows which post types it will use more or less often (e.g. "Customer story ×1.6"), your best Instagram hours, and your best post. The next "Plan my week" uses those weights.

## 3e. Dated offers

1. **Social Media → AI planner → Offers → New offer** (owner/admin): "10% off Statuario", terms "Minimum 500 sq ft", occasion "Diwali", ending in 2 days. It shows as **on now**. A manager sees the list but can't change it.
2. An old free-text "Current offers" note appears here automatically as an offer with no end date.
3. **Plan my week:** offer posts say "valid till …", and near the end "last days". A post planned for after the offer ends is left out, and the run report says why.
4. Schedule a post announcing the offer, then click **Stop** on the offer: at its time the post doesn't go out and says the offer has ended or was stopped.

## 3f. Post ideas from what customers ask

1. Have a few customers ask questions on WhatsApp (e.g. "Statuario ka rate kya hai?", "What thickness for a kitchen top?", "Do you deliver to Jaipur?").
2. **AI planner → What your customers keep asking → Find questions.** Within seconds you see up to 6 topics with "asked N×", an example question and a post idea. Phone numbers in the chats never reach the AI.
   - Fewer than 5 questions in 30 days: it says so instead of guessing.
   - Refresh works once an hour.
3. **Write this post** opens the composer with "Write with AI" filled in. Generate, and the post answers that question from your own products and facts.

## 3g. Posts from yard updates (operations forms)

1. **Social Media → Settings → Posts from yard updates.** Switch on a form the team fills with photos, e.g. "Block arrival".
2. Have a team member submit that form with a photo. About a minute later a draft post with that photo is in **Needs approval**.
   - Rates, suppliers, vehicle numbers and phone numbers in the form are never used in the post.
   - An update without a photo makes no post. At most 3 such drafts a day.
   - The photo is added to Marketing materials as inactive (tag `from-operations`), so the sales AI doesn't send it to customers.
3. Approve or edit it like any AI draft.

## 3h. Customer photo and review requests

1. **Social Media → Settings → Ask happy customers for a photo and a review.** Switch it on, pick the days (e.g. 3) and, if you use DoubleTick, an approved template for customers who haven't messaged in 24 hours.
2. Mark a test lead **Won** (use your own phone number as the customer). After the chosen days, within the hour, the customer gets the message on WhatsApp.
   - Only deals won after you switched it on are asked; each customer at most once in 90 days.
3. Reply from that phone with a photo and "Lovely floor! yes, share". About 30–90 minutes later:
   - the words are saved as a testimonial (Knowledge → testimonials), and
   - a customer-story draft with the photo is in **Needs approval**.
4. Reply without "yes" instead: it waits under **Performance → Customer reviews**. Use "Customer agreed: use it" only if they agreed.

## 3i. Offline ads with QR codes (G8.1)

1. **Social Media → Offline & QR → New campaign:** e.g. "Newspaper ad, Sunday", kind Newspaper ad, cost ₹8,000. Create: the QR code opens.
2. **Print poster / Print 12 stickers:** a print page opens (allow pop-ups if asked). **Download for printing:** a large PNG for the print shop.
3. **Scan the QR with a phone:** WhatsApp opens to the business number with "Hi <business>, I saw your newspaper ad… (ref XXXXX)". Send it: the chat becomes an enquiry for this campaign, and its Scans and Enquiries go up.
4. **Move that lead to a won stage with a value:** Sales, Revenue, cost per enquiry and "Back per ₹1" update.
5. **Edit:** change the cost and the numbers follow. **Archive:** it leaves the list and the totals; **Show archived** brings it back into view.
6. Without a business WhatsApp number, creating a campaign says to connect one first.

## 3j. Blog (G9.1) and the VentaIQ blog (G9.A1)

1. Website → **Blog** → **New post**, give it a title, and write at least a few sentences. Use H2, a list, a link and a photo from the library.
2. Set tags, a cover and the Google description. Press **Publish now**.
3. Open the site: the menu shows **Blog**, `/blog` lists the post and the post page shows the cover, tags and a WhatsApp button. The button goes through `/api/r/<code>`, and the WhatsApp message names the article.
4. View the page source: there is BlogPosting JSON-LD, and `og:type` is `article`. `/sitemap.xml` on the site lists the post.
5. Schedule a second post for tomorrow: it isn't on the site. **Unpublish** the first one: it leaves the site, and once no post is live, Blog leaves the menu.
6. VentaIQ's own blog: set `PLATFORM_BLOG_ORG_ID` on the backend to the VentaIQ org. Its live posts show at `app.ventaiq.si/blog` without "Website by VentaIQ".

## 3k. AI blog drafts (G9.2) — needs the org's AI provider

1. Website → Blog: "Ideas for your next post" lists ideas with where each came from (Google search, Customers ask, Season, Product, Your trade) and "AI drafts this week: 0 of 2".
2. **Write this** on an idea → choose a language → **Make a brief**. Change a section heading, add a tip from your own work, then **Write the draft**.
3. The editor opens on a draft. Prices and sizes match your products; any other number is a `[Fill in: …]` line. The notice at the top counts the lines left.
4. **Publish now** is refused until every fill-in line is replaced. Replace them and publish.
5. Make a second AI draft: the third is refused for 7 days. Hand-written posts still work. The idea you wrote no longer shows in the list.

## 3l. Redirects and not-found log (G9.4)

1. Open a missing address on your site twice, e.g. `/products/statuario-old`, and once `/wp-login.php`.
2. Website → **Redirects**: the first shows under "Addresses visitors asked for that don't exist" with a suggested page; `/wp-login.php` does not.
3. Add a redirect from `https://your-old-site/catalogue.html` to `/products`. Open `/catalogue.html` on your site: it lands on `/products`.
4. Try redirecting a live page, the home page, or making a loop: each is refused with a reason.
5. After a site import (G7.6), Redirects lists the old addresses that moved, marked "Site import".

## 3m. Blog calendar, sharing and refresh (G9.3)

1. Website → Blog: "Blog calendar" shows 8 weeks. Set "Posts a week" to 2: weeks ahead with fewer posts say "Needs a post".
2. Open a draft, set "Planned for" to a day next week and save: it appears in that week.
3. Open a published post → **Make a social post**: the social composer opens with the title, summary, link and cover. **Copy for WhatsApp** copies the same text.
4. Change a product the post names (full name), e.g. its price. The post shows "Needs a refresh" in the list and the reason in the editor. **It's up to date** clears it.

## 3n. Google numbers per post (G9.6)

1. With Search Console connected (or VentaIQ's own set up) and a day of sync: Website → Blog shows "Google clicks" and "Sales" per post, and "What Google says to do next".
2. Open a published post: "On Google (28 days)" lists its clicks, times shown, position and top searches.
3. Two posts shown for the same search appear under "Posts compete"; searches on page two with no post appear under "Write about".
4. VentaIQ's own Search Console: set the three `PLATFORM_…`/`SITES_ROOT_DOMAIN` settings. A business without its own connection sees its numbers on Website → Google search with a note saying where they come from.

## 3o. Local pages (G9.5)

1. Website → **Local pages**: add Jaipur and Ajmer, then **Save cities**. Each city shows its enquiries and buyers.
2. Make a page for Jaipur with a product. Write one line about the city and **Approve and publish**: it is live, the menu shows "Areas we serve", and the checks list what keeps it out of Google. The page source has `noindex, follow`.
3. Add 80+ words of your own and two local questions with answers, then save: "Passes", the page loses `noindex`, and `/sitemap.xml` lists `/in` and the page.
4. Make a second page whose text is the first with the city swapped: it is flagged as a copy and stays out of Google.
5. A fifth new page in one month is refused.

## 3p. Blog drafts on your own WordPress or Shopify site (G9.7)

1. Connect your WordPress or Shopify site (Website → Check → Connect your website).
2. Open a blog post → **Your own website** → **Send as a draft to WordPress/Shopify**.
3. In WordPress (Posts → Drafts) or Shopify (Online Store → Blog posts, hidden), the article is there unpublished; its last line is a "Chat with us on WhatsApp" link through `/api/r/<code>`.
4. "Open it there" in the editor goes to the draft. A post with "Fill in" lines can't be sent.

## 4. AI planner (needs the org's AI provider)

1. **Social Media → AI planner:** set posts per week, posting times, language (e.g. "Hinglish"), a "Never say" word, a current offer, and a monthly budget. Save.
2. **Plan my week.** Within a minute:
   - drafts appear in **Needs approval**, each badged **AI**; hover to see which facts it used;
   - the run report shows how many were saved, which drafts were thrown away and why (generic phrasing, repeats, no real fact), and the cost.
3. Edit an AI draft and approve it. It shows **AI · edited**, and future drafts learn from your edit. Reject one with a reason: the reason is fed back into the next run.
4. **Composer → Write with AI:** give a brief ("Sunday opening hours") and Generate. Try **Rewrite → Shorter**.
5. **Budget:** set it to `0` and drafting is refused with a clear message.
6. **Voice examples:** paste 2–3 posts you've written, or "Import from Facebook/Instagram" (needs the read permission on those connections).

## 4b. Template videos

Rendering needs **ffmpeg** and **Chromium** on the backend host. The Docker image includes both. For local runs, install ffmpeg and set `PUPPETEER_EXECUTABLE_PATH` if Chromium isn't found.

1. **Social Media → Videos.** Pick **Product spotlight**, then **Reels / Status (9:16)**, then **Make video**.
   - Expected: "Waiting" → "Making…" → a playable video in about a minute.
2. Try each template:
   - **New arrivals** — set a title.
   - **Customer review** — needs a testimonial.
   - **Offer** — write the offer text.
   - **Photo showcase** — uses Marketing Materials photos.
   - An org without the needed data gets a clear message ("Add products to your catalogue first").
3. Try **Feed (1:1)**, and a product or testimonial written in Hindi. The text renders correctly.
4. **Use in a post** opens the composer with the video attached. **Download** saves the MP4. The video also appears in **Marketing Materials**.
5. Local dev without S3: files are saved under `uploads/products/...`, but `/api/media/file/:name` only serves the top of `uploads/`. Configure S3/R2 (as in production) to play them in the browser. This is an existing limitation of local storage and also affects normal Marketing Materials uploads.

## 5. Known limits (by design, for now)

- Posting needs Meta App Review (see above). LinkedIn company pages need LinkedIn's Community Management API approval, and public YouTube uploads and higher quota need Google's API audit. Engagement (comments → inbox) and WhatsApp voice-note → post are planned for phase S3.
- Website custom domains and campaign landing pages are phase W2.
- The block editor uses forms and up/down buttons, not drag-and-drop on the page itself.
- Charts in the Visitors tab are totals and top pages only.

## 6. Automated tests

```bash
cd backend
npx jest src/modules/social src/modules/sites            # unit tests
# Full DB/Redis tests (use a scratch, fully migrated DB; Redis db 15 is flushed):
SOCIAL_TEST_DATABASE_URL=postgres://… SITES_TEST_DATABASE_URL=postgres://… \
  npx jest src/modules/social src/modules/sites            # 85 tests
```
