# G11: A blog editor anyone can use, and publishing everywhere (plan)

G10 made the blog complete: SEO panel, AI assistant, blocks, history, sending to WordPress and
Shopify, and measuring. It is now powerful but crowded. The post page is one long scroll of
cards: the writing assistant and SEO panel sit under the text, and settings are spread over five
cards on the right. A shop owner who has never written a blog doesn't know where to start.

G11 does three things:

1. **Linking and selection tools.** Select words to link them to your own pages, or to sources.
   VentaIQ also finds the links you should add, and adds links to a new post from your older
   posts.
2. **One publish flow, everywhere.** One "Publish" puts the post on the VentaIQ site, the
   company website (any kind), other blog platforms and social media, with one main address so
   Google doesn't see copies.
3. **A clean, calm editor.** A writing canvas with a single side panel and a guided start for
   people who don't blog. A simple mode hides the expert settings.

---

## Where we are (what G11 builds on)

| Area | Today |
|---|---|
| Editor | TipTap; toolbar; "/" menu and "Add block"; blocks (tables, boxes, FAQ, gallery, video, WhatsApp button, product card); AI on selected text; autosave, history |
| Links | Link box with own pages, posts and products; nofollow/sponsored; "Suggest links" (whole post) |
| SEO | Panel under the text: SEO and readability scores, Google preview, share card, advanced |
| Publishing | VentaIQ site (now or scheduled); WordPress and Shopify (draft or update, SEO fields); social post drafts; copy for WhatsApp |
| Measuring | Per-post Google numbers and links; "Fix older posts" |
| Not done (at the start of G11) | Custom domains for VentaIQ sites (built in G11.6); RSS feed and telling search engines a post is new (built in G11.4) |

---

## G11.1 A clean, professional editor — built

What was built:
- **Writing canvas:** cover photo in place (add, change, remove), a large title without a box,
  the summary right under it, then the text (18 px, about 720 px wide). The old cards around the
  writing are gone.
- **Slim toolbar:** Add block, photo, link (Ctrl/⌘+K), "Write with AI" (headings, intro,
  conclusion, FAQ, TL;DR, suggest links), undo/redo. A "+" appears at an empty line for blocks;
  "/" still works.
- **One side panel with tabs:** Checklist, SEO, Publish, Settings (⚙) and Results (📊, live
  posts). On screens under 1080 px it is a bottom sheet ("Post settings" button).
- **Checklist:** 9 items in plain words (title, cover, summary, Google words, length, photo
  descriptions, own links, "Fill in" lines, SEO score), each with a button that goes to the place
  to fix it (focuses the field, opens the cover picker or SEO tab, selects the photo without a
  description or the "Fill in" line, or asks the AI for headings).
- **Top bar:** back, title, state, save state ("Saved at 10:53"), Preview, **Publish** (opens the
  Publish tab), and "…" (save now, history, shortcuts, delete).
- **Status bar:** words and reading time, SEO and readability scores (click: SEO tab), language,
  **Simple / Advanced**, keyboard shortcuts, **Focus mode** (hides the panel).
- **Simple mode** (default, remembered per browser): the SEO tab hides related keyphrases and the
  Share and Advanced tabs. Advanced shows everything from G10.2.
- **Shortcuts:** Ctrl/⌘+S save, Ctrl/⌘+K link, Ctrl/⌘+Shift+P preview, Ctrl/⌘+/ the list.
- Every G10 setting is still there: Settings tab (cover description, tags, category, contents,
  author), Publish tab (publish/schedule, website, sharing), Results tab (performance, searches).

Plan as written:

### The layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Posts   Granite or marble?        Draft · Saved 12:03    Preview  [Publish ▾]│  ← one slim top bar
├──────────────────────────────────────────────────────┬───────────────────────┤
│                                                      │ ☐ Checklist  SEO  ⚙  ↗ │  ← one side panel,
│        [ + Add a cover photo ]                       │                       │    one tab at a time
│                                                      │  Ready to publish 6/8  │
│   Granite or marble for a kitchen top?               │  ✓ Title               │
│   A short summary that shows on Google…              │  ✓ Cover photo         │
│                                                      │  ✗ Focus keyphrase  →  │
│   Granite is hard and handles hot pans…              │  ✗ 2 photos need alt → │
│   ┌──────────────────────────────┐                   │  ✓ 600+ words          │
│   │ B  I  🔗 Link ▾  H2  H3  ❝  ✨AI▾ │  ← on selection   │                       │
│   └──────────────────────────────┘                   │                       │
│ ⊕ (at an empty line: add a block)                    │                       │
│                                                      │                       │
├──────────────────────────────────────────────────────┴───────────────────────┤
│ 742 words · 4 min read · SEO 78 · Readability 64 · English          Focus ◐  │  ← status bar
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Writing canvas** in the middle (about 720 px wide, like Medium or Ghost): the cover photo
  area, a large title without a box, the summary right under it, then the text. No cards around
  the writing.
- **Formatting appears where you are:** a floating toolbar on selected text (G11.2), and a "⊕"
  button at the start of an empty line for blocks. The fixed toolbar shrinks to undo/redo,
  "Add block" and "More" (the full list), for people who prefer buttons.
- **One side panel with tabs:** Checklist, SEO, Settings (address, summary, cover, category,
  tags, author, table of contents, article type) and Publish (G11.4). History and Performance
  open from the panel's "More". It can be closed; on a phone it becomes a bottom sheet.
- **A status bar** at the bottom: words, reading time, the two scores (click to open them),
  language and "Focus mode" (hides everything but the text).
- **Top bar:** back, post title, save state ("Saved 12:03", "Saving…", "Unsaved"), Preview and
  one **Publish** button (opens the publish panel). Delete, duplicate and history move to a
  "…" menu.
- **Look:** Mantine colour variables only, quieter borders, one accent colour for actions,
  consistent 8 px spacing, sticky panels. Dark mode follows the app.
- **Keyboard:** Ctrl/⌘+S save, Ctrl/⌘+K link, Ctrl/⌘+Shift+P preview, "?" shows all shortcuts.

### Simple and Advanced

- **Simple** (the default for new users): the side panel shows the Checklist and Settings with
  plain words ("Words people type into Google" instead of "focus keyphrase"); the SEO tab shows
  only the score and the top three things to fix, each with a "Fix it" button (G10.4 AI or a
  jump to the right place). Expert fields (canonical, noindex, schema type, related keyphrases)
  are hidden.
- **Advanced:** everything from G10.2, as today.
- The choice is per user and remembered.

### Acceptance

- The whole editor fits one screen at 1366×768 without scrolling past the text.
- Nothing from G10 is lost: every setting is in the side panel or "More".
- Screen-reader labels and keyboard access for every control; works at phone width.

**Effort:** 1.5–2 weeks (front end only).

---

## G11.2 Selection tools and linking — built

What was built:
- **Selection toolbar** (on the page, above the panel): bold, italic, underline, strike,
  highlight (`<mark>`); **Link** with the business's own pages, posts and products that match
  the selected words first (common words like "about" don't count), a search, or an address with
  new-tab/nofollow/sponsored; **Turn into** (text, H2–H4, quote, lists) and **Put in a box**
  (tip, warning, note, takeaways); **Add a source** (`<sup data-source>`: the site numbers them
  [1], [2]… and adds a "Sources" list; the same address keeps its number; WordPress/Shopify copies
  get the same); **Add to FAQ** (the selected question and answer go to the post's FAQ block, made
  if missing); **AI** with **"Tell the AI…"** (the owner's own instruction, action `custom`) next
  to the rewrite and translate actions. A one-paragraph answer replaces the words in the line.
- **Link ideas** (Checklist): words in the post that match another post's keyphrase or short
  title, or a product or page name; "Link" adds it, "Ignore" hides it. Warnings for link words
  like "click here" and pages linked twice.
- **Links from your older posts** (Checklist, live posts): older live posts that mention this
  post's keyphrase, related keyphrases or title, with the sentence; "Add link there" changes that
  post (never in a heading, caption or existing link), keeps it in its history (reason "Link
  added") and clears its saved editor document so the editor reads the new text.
- **Broken links** ("Fix older posts"): outside links and sources of live posts are checked once
  a week in the background when the blog page is opened (up to 150, four at a time, through the
  website check's safe fetch); 404/410 and sites that don't exist are listed. 403/429/5xx are not
  counted (often robot blocks or short outages). Kept in Redis for 8 days.
- **Backlinks** checklist is not built yet (see below).
- **Tests:** `site-blog-health.util.spec.ts` (links only where they can go, Hindi, sources and
  outside links), `site-blog-blocks.util.spec.ts` (sources), `site-blog-editor.db.spec.ts` (links
  from older posts end to end), `site-blog-health.db.spec.ts` (dead links against a local server),
  `site-blog-assist.util.spec.ts` (own instruction), `npm run test:links` (ranking, phrases, link
  words).

Plan as written:

### The selection toolbar (select any words)

| Button | What it does |
|---|---|
| **B / I / U / S, highlight** | Formatting |
| **🔗 Link ▾** | A small search box. Shows your **own pages, posts and products that match the selected words first** (ranked by word overlap with the selection, cornerstone posts on top), then "paste an address". Outside links get new-tab / nofollow / sponsored switches |
| **H2 / H3 / Quote / List** | Turn the selected line into one |
| **Box** | Put the selection in a tip, warning, note or key-takeaways box |
| **Source** | Add a source for a claim: a small number in the text and a "Sources" list at the end with the link (trust for Google, E-E-A-T) |
| **✨ AI ▾** | Today's rewrite and translate actions, plus **"Tell the AI…"** (your own instruction, e.g. "make this sound more confident for builders") |
| **Add to FAQ** | Turns the selected question (and the text after it) into an FAQ entry |

### Links VentaIQ finds for you

- **Link suggestions in the text** (like Yoast Premium or Link Whisper): VentaIQ looks for words
  in the post that match your other posts' keyphrases and titles, and your product and page
  names. They show in the side panel ("‘granite kitchen top’ → Granite or marble?") and as a faint
  underline in the text. One click adds the link; "Ignore" hides it.
- **Links from older posts to this one:** after publishing, "Add links to this post from 3 older
  posts": VentaIQ finds the sentence in each older post that fits, shows it with the link added,
  and changes those posts only when you approve each one (each change kept in their history).
- **Link checks** in the checklist:
  - generic link words ("click here", "read more");
  - two links to the same page;
  - no link to a cornerstone post, or no outside source.
- **Broken links:** once a week VentaIQ checks the outside links in live posts, through the
  website check's safe fetch. Dead ones are listed in "Fix older posts", with the post and the
  sentence.

### About "backlinks" (links from other websites to yours)

These can't be added from the editor: another site has to link to you. What VentaIQ can do:

- a **"Get links to your site" checklist** for Indian businesses: IndiaMART, JustDial, Sulekha,
  TradeIndia, the industry association's member list, suppliers' and customers' "our partners"
  pages, local news. Each item has the business's ready text and link, and can be ticked off;
- **shareable assets that earn links:** price guides, comparison tables and city pages (G9.5) are
  what other sites link to; the checklist suggests which of your posts to offer.
- **Tracking:** Google's Search Console shows backlinks on its website, but its API does not, so
  VentaIQ can't list them for free. A paid source (e.g. DataForSEO backlinks) could be added
  later with the content score (G10 decision 1).

**Effort:** 1–1.5 weeks.

---

## G11.3 Guided writing for people who don't blog

- **A start screen for an empty post:** "What do you want to write?" with ready **templates**,
  each with an outline and short hints inside the text (grey, disappear when you type):

  | Template | Outline |
  |---|---|
  | How-to guide | The problem · what you need · steps · common mistakes · ask us |
  | Product comparison | Quick answer · side-by-side table · when to pick each · prices · ask us |
  | Buyer's guide | Who it's for · what to check · price range · questions to ask · ask us |
  | Project story | The customer's need · what we did · photos · result · their words |
  | Price guide | Price range table · what changes the price · how to save · get a quote |
  | FAQ article | 5–8 questions from your inbox (G2.2) with answers |
  | News / new arrival | What's new · photos · price · until when · WhatsApp button |

  Templates fill the product names, city and business name from the CRM. "Write it with AI"
  (G9.2) stays as the other option.
- **Hints that teach while writing:** the checklist explains each item in one line, with an
  example from the business's own industry, and jumps to the place to fix it.
- **"Explain this" on every score:** what Google looks for, in two sentences.
- **Voice to text:** a microphone button that types what you say (the browser's own speech
  recognition where available; Hindi and Indian English work in Chrome). The idea list's
  "post by WhatsApp voice note" can follow.

**Effort:** 1 week.

---

## G11.4 One publish flow for every destination — built

What was built:

- **Publish panel** (editor → Publish): Check (blockers and warnings, warnings never block),
  When (now or a date), Where (VentaIQ site, the connected WordPress / Shopify site with a
  Draft / Publish switch and a "Main address" badge, social), then one Publish button with a
  result per destination in plain words. A live post shows each destination's state,
  **Update everywhere** (asks first when the website copy is live), "Send to WordPress too",
  share buttons, and **Unpublish** with an "also unpublish the website copy" choice.
- **Publishing settings** (blog list → Publishing settings), stored in
  `organizations.settings.blogPublishing`: main address (website or VentaIQ site), what Publish
  does on the website (draft or publish), RSS feed link, developer webhook URL with a signing
  secret (`x-ventaiq-signature: sha256=<HMAC>`), a test button and "new secret".
- **Main address:** with "website", the VentaIQ copy's canonical points to the live website copy;
  with "VentaIQ site", the canonical sent to WordPress / Shopify points to the VentaIQ address.
- **WordPress / Shopify:** publish directly or schedule (WordPress `future` + `date_gmt`, Shopify
  `isPublished` + `publishDate`); a new post is a draft unless the owner chose publish; unpublish
  sets the website copy back to draft / hidden. Shopify links now use the shop's primary domain.
- **Telling search engines and readers:** RSS 2.0 at `/rss.xml` on every VentaIQ site (30 newest
  posts), IndexNow ping (production, VentaIQ subdomains only, key served at `/indexnow.txt`), and
  the `post.published` / `post.updated` / `post.unpublished` webhook.
- **MCP:** 11 blog tools (`list_blog_posts`, `get_blog_post`, `create_blog_post`,
  `update_blog_post`, `publish_blog_post`, `update_blog_post_everywhere`, `unpublish_blog_post`
  (asks to confirm), `get_blog_health`, `get_blog_post_performance`,
  `get_blog_publishing_settings`, `update_blog_publishing_settings`), scopes `blog.read` /
  `blog.write`, and MCP hints on the blog pages.

Not built in G11.4:

- **Search Console sitemap resubmit:** the G7.4 connection has a read-only scope; it needs the
  write scope (`webmasters`) and a re-connect. The sitemap itself is served and listed in
  robots.txt.
- **WhatsApp "new article"** to customers: waits on decision 6 (news opt-in).
- **JSON feed:** RSS only for now.

The plan as written:

### The publish panel

Clicking **Publish** opens one panel:

1. **Check:** the checklist again, with blockers ("Fill in" lines) and warnings (low SEO score,
   missing alt text, broken links). Warnings never block.
2. **When:** now, or a date and time (one schedule for all destinations).
3. **Where:** a list of destinations with a switch each, and their state:

   ```
   ● Your VentaIQ site          stone-expert.ventaiq.si/blog/…     Live ✓
   ● stonexpert.in (WordPress)  Main address ★                     Draft there
   ○ LinkedIn company page      Share a link post
   ● Instagram + Facebook       Post with the cover photo           Draft
   ○ Customers on WhatsApp      To 214 who agreed to news          Off
   ```

4. **Publish** runs all of them and shows a result per destination, with links and any errors,
   in plain words.

After that, editing the post shows **"Update everywhere"**: the VentaIQ site, the website copy
and any platform copies update together. Social posts stay as they were.

### One main address (to stop Google seeing copies)

Today a post can be live on the VentaIQ site and on the business's WordPress site with no link
between them, so Google sees two copies and may pick the wrong one. G11 adds one setting per
business, **"Where articles live"**:

- **On my website** (the default when a website is connected): the website copy is the main
  address. The VentaIQ copy points Google to it (canonical) and stays for preview and WhatsApp
  sharing.
- **On my VentaIQ site:** the website copy points Google to the VentaIQ address (canonical, sent
  with the SEO fields as in G10.6).

Platform copies (Medium, Blogger etc.) always point to the main address.

### Telling search engines and readers

- **Sitemap** (exists) plus **Search Console sitemap resubmit** after publishing (Search Console
  API `sitemaps.submit`, using the G7.4 connection).
- **IndexNow** ping for Bing and others (free; Google doesn't use IndexNow, and Google's Indexing
  API is only for jobs and live events, so it is not used).
- **RSS feed** at `/blog/rss.xml` on every VentaIQ site (for email tools and readers) and a JSON
  feed.
- **Webhook "post published / updated"** for developers and Zapier/n8n.
- **WhatsApp "new article"** to customers who agreed to news (broadcasts, opt-in only).

### WordPress and Shopify, completed

- Publish directly (not only a draft), and **schedule** there for the same time (WordPress
  `future` status with the date; Shopify `publishDate`), when the owner turns it on. Draft stays
  the default.
- Unpublishing in VentaIQ asks whether to unpublish the website copy too.

**Effort:** 1.5–2 weeks.

---

## G11.5 More places to publish — first part built: connecting from the blog, bringing in existing posts

What was built (WordPress and Shopify, the two platforms already connected in G7.3):

- **Connect from the blog:** Blog → Publishing settings → **Your website** shows the connection
  (site, platform, SEO plugin, user), **Test connection** (logs in again and saves the result,
  `POST website-connection/test`), Reconnect and Disconnect, and the connect form with its
  step-by-step guide (WordPress application password, Shopify app token). The Publish panel shows
  **Connect your website** when none is connected. "Other" (Wix, Squarespace, custom sites)
  points to the own-domain option (G11.6). The form is shared with the website check
  (`components/website/WebsiteConnection.tsx`).
- **Bring in existing posts** (`blog-import.service.ts`, `GET/POST sites/me/blog-import`): up to
  300 live or scheduled posts, newest first, read with `listArticles` (WordPress REST with
  `_embed` for categories, tags and the featured image; Shopify Admin GraphQL `articles`). Runs in
  the background with progress (kept 7 days in Redis, one run per business at a time). Each post:
  - becomes a **live VentaIQ post** with its title, text (cleaned by the blog's allow-list),
    summary, category, tags and date; scheduled ones go live at the same time;
  - is **linked to its copy on the site** (`shared` with `imported: true`): its canonical points
    to the site's article (https sites), the blog check, link suggestions and "update
    everywhere" include it, and updates change the same article there;
  - gets its **featured image as the cover** (copied into the library, inactive for the sales AI)
    and, on WordPress, remembers the media id so an update doesn't upload it again;
  - keeps its **SEO description** (Yoast and Shopify from the API; Rank Math read from the page).
  Posts already in VentaIQ (sent from here or imported before) are skipped, so it can be run
  again to pick up new posts.
  - **Heavy posts** (page builders such as Elementor): posts are read 32 at a time
    (`listInPages`), and a page too big to read (over 8 MB, or over 32 MB unpacked) is asked
    for again at half the size, down to one post. A single post still too big is passed over
    where the platform allows it (WordPress, Ghost, Webflow); on Shopify and Blogger the import
    stops and says so. WordPress asks only for the fields used (`_fields`), so the raw
    page-builder text is not sent as well.
- **Drafts come in as drafts** (WordPress draft/pending, Shopify unpublished, Ghost draft,
  Webflow staged-only items, Blogger DRAFT): a VentaIQ draft linked to that same post there.
  Publishing it here (the Publish panel picks "Publish on <site>" for such a draft) updates and
  publishes that post on the website — no second copy.
- **One address per post (redirect):** publishing setting `redirectToWebsite` (on by default,
  shown when the website is the main address). The VentaIQ page of a post that is live on the
  website (an https copy) answers with a permanent redirect there (`GET public/sites/:sub`
  returns `{ redirect }`; the site page sends a 308). Blog lists, related posts and the RSS feed
  link straight to the website copy, and the sitemap leaves those pages out. A post that names
  another main address (its own canonical) keeps its page. MCP:
  `update_blog_publishing_settings.redirectToWebsite`.
- **Updating an imported post keeps the site's own layout:** VentaIQ's editor cleans the text
  (galleries, plugin blocks, shortcodes' output may not survive), so its text goes back to the
  site only once it was changed in VentaIQ (a hash of the text as imported); title, SEO, tags
  and status still go. An imported post never sends its summary as the SEO description. The
  Publish panel says so on imported posts.
- **MCP:** `get_blog_website`, `check_blog_website_connection`, `import_blog_posts_from_website`
  (confirm), and an MCP hint on the blog page. Logins are connected in the app only.
- **Fixed on the way:** local disk storage served no library photo (files sit in sub-folders,
  the link carries only the file name); `/api/media/file/<name>` now finds them and accepts only
  a plain file name.

**Ghost, Webflow and Blogger — built** (same publish flow, "update everywhere", unpublish and
bring-in as WordPress; all three are connected for the blog only, so the website check says page
titles and photo descriptions there are changed by hand):

| | Ghost | Webflow | Blogger |
|---|---|---|---|
| Login | Custom integration: API URL + Admin API key (HS256 JWT, 5 min, aud `/admin/`) | Site API token (CMS read/write, Sites read); VentaIQ lists the CMS collections and the owner picks the blog one | Google sign-in (`blogger` scope), refresh token kept encrypted; the owner picks one of the account's blogs |
| Text | HTML (`?source=html`) | The collection's rich text field | HTML |
| Photos | Uploaded to Ghost's image library; cover = feature image | Cover in the image field (Webflow copies it); inline photos stay linked | Linked from VentaIQ; cover first in the post (Blogger's post picture) |
| SEO | Meta title/description, canonical, Open Graph | Mapped meta title/description fields, if the collection has them | None in the API (note to set the search description in Blogger) |
| Tags | Tags (category first) | — | Labels (category first) |
| Publish / schedule | `published` / `scheduled` + `published_at` | Publish by id; a live post is updated on the live item; no scheduling in the API (saved as a draft, with a note) | `publish` / `publish?publishDate=`; unpublish = `revert` |
| Updates | With Ghost's `updated_at` (collision check) | PATCH staged or live item | PATCH |

- Webflow's field map (body, summary, image, meta title/description, date) is found when connecting
  and kept in `website_connections.settings` (migration `0296_website_connection_settings`,
  additive); a collection with required fields VentaIQ can't fill is refused with their names.
- Network failures while connecting answer in plain words ("Could not reach Webflow …"), not as a
  server error.

**Blogger needs a one-time Google setup on production** (owner, in the Google Cloud project that
already has the Search Console sign-in): enable the **Blogger API v3**, add the redirect URI
`https://<api host>/api/blogger/oauth/callback`, and add the `https://www.googleapis.com/auth/blogger`
scope to the OAuth consent screen. Google treats it as a sensitive scope: until the app is
verified, only test users added on the consent screen can sign in (others see "unverified app").
The app keys are the same as Search Console (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, or
`BLOGGER_CLIENT_ID` / `BLOGGER_CLIENT_SECRET` to use another app).

Next in G11.5: Wix (decision 3).

The plan as written:

## G11.5 More places to publish

| Platform | How | Login | What goes | Notes |
|---|---|---|---|---|
| **Wix** | Blog Draft Posts API (create, update, publish) | Wix app (OAuth); needs a Wix app listing | Title, text (HTML converted to Wix rich content), cover, tags, categories, SEO title/description | Wix is common with small Indian businesses |
| **Webflow** | CMS API v2: create item, publish | Site token | Fields mapped once to the blog collection (title, slug, body, image, summary, SEO) | The owner maps fields on first use |
| **Ghost** | Admin API | Admin API key | Everything incl. SEO, canonical, feature image | Simple |
| **Blogger** | Blogger API v3 | Google login (same as Search Console) | Title, HTML, labels | Blogspot sites |
| **WordPress.com** | WordPress.com REST API | WordPress.com login (OAuth) | As self-hosted WordPress | Verify which plans allow it |
| **Medium** | No API for new apps (closed to new integrations) | — | "Import to Medium" button opens Medium's import with the post address; Medium keeps the canonical link | One click by the owner |
| **LinkedIn** | No API for articles | Existing LinkedIn connection | Link post on the Company Page (Posts API, "article" share with cover and summary); "Copy as LinkedIn article" for a manual article | Article/newsletter by hand |
| **Squarespace, GoDaddy, Zoho Sites, others** | No blog API | — | "Copy for your website": clean HTML + photos as a zip, or the subfolder/subdomain options (G11.6) | |

**Effort:** Ghost, Blogger, Medium, LinkedIn: 1 week. Webflow: 3–4 days. Wix: 1 week + app
review time.

---

## G11.6 The blog on the company's own domain — subdomain built (certificates: Traefik on Coolify)

What was built (option 2 below, for the whole site: blog.company.com, www.company.com or
company.com):

- **Website → Details → "Your own domain"** (owner/admin): type the domain, get the DNS records
  to add, see where it stands (Waiting for DNS → Getting the security certificate → Live), "Check
  now", "Stop using this domain".
  - blog.company.com / www.company.com: one **CNAME** to the site's VentaIQ address
    (`{subdomain}.<SITES_ROOT_DOMAIN>`). The CNAME names the site, so nothing else is needed.
  - company.com (a main domain can't take a CNAME): an **A record** to the VentaIQ server plus a
    **TXT** record `_ventaiq.company.com` with the site's code (an A record alone doesn't say which
    site the domain is for).
- **Checks** (`site-domain.service.ts`): when the domain is set, on "Check now" and every 10
  minutes (sites queue, `check-domains`). DNS right → the domain is listed for Traefik, which gets
  a Let's Encrypt certificate → VentaIQ opens `https://<domain>/ventaiq-domain.txt` and compares
  the site's code → **live**. A live domain survives two failed checks (a DNS blip) and falls back
  to the VentaIQ address on the third. One domain per site, one site per domain.
- **Once live** the own domain is the site's one address: the VentaIQ address redirects there
  (308, path kept; old links keep working), and canonicals, JSON-LD, sitemap, robots.txt, RSS,
  post links in G11.4 publishing (results, webhook, the website copy's canonical) and IndexNow
  pings use it.
- **Routing** (`frontend/src/proxy.ts`): a host that isn't VentaIQ's is looked up
  (`GET public/sites/by-host`) and served as that site; lookups are cached for a minute.
- **MCP:** `get_site_domain`, `set_site_domain` (confirm), `check_site_domain`,
  `remove_site_domain` (confirm), with MCP hints on the Website page.
- Migration `0284_site_domain_state` (additive): `sites.domain_state` jsonb.

**One-time server setup (prod, needs the owner's go-ahead; until then domains stop at "Getting
the security certificate"):**

1. Find the frontend's Traefik service name (read-only):
   `docker inspect seoe4w5vand2tewp7bpn5bui-<id> --format '{{json .Config.Labels}}' | tr ',' '\n' | grep 'traefik.http.routers.*service'`
   (looks like `https-0-seoe4w5vand2tewp7bpn5bui`; add `@docker`).
2. Backend env (Coolify → backend → Environment variables), then redeploy the backend:
   - `CUSTOM_DOMAINS_TRAEFIK_SERVICE=<service>@docker`
   - `CUSTOM_DOMAINS_CONFIG_TOKEN=<random string>`
   - optional, if Coolify's names differ: `CUSTOM_DOMAINS_CERT_RESOLVER` (default `letsencrypt`),
     `CUSTOM_DOMAINS_HTTP_ENTRYPOINT` (`http`), `CUSTOM_DOMAINS_HTTPS_ENTRYPOINT` (`https`).
3. Coolify → Servers → Proxy → Configuration: add to the Traefik `command:` list, then restart
   the proxy (a few seconds of downtime for every site, so at a quiet hour):
   - `--providers.http.endpoint=https://<api host>/api/public/sites/traefik-config?token=<token>`
   - `--providers.http.pollInterval=60s`
4. Check: `curl 'https://<api host>/api/public/sites/traefik-config?token=<token>'` returns the
   routers, and the Traefik log has no provider errors.

**company.com/blog (subfolder, "path" mode) — built.** The owner picks "yourcompany.com/blog (the
blog only)" on the same card. Their website stays as it is; their server forwards `/blog` and
`/_next/` (the blog's styles and scripts) to the site's VentaIQ address. The card gives the rule
ready to paste for a **Cloudflare Worker** (works for any site whose domain is on Cloudflare,
also Wix, Squarespace and GoDaddy sites), **Nginx**, **Apache**, **Vercel** (`vercel.json`
rewrites) and **Netlify** (`_redirects`).
- **Check** (`checkBlogProxy`): `https://company.com/blog/ventaiq-domain.txt` must show the site's
  code, and a `/_next/static/…` file from the blog page must load through `company.com`. On
  set, "Check now" and every 10 minutes; a live blog survives two failed checks. No DNS change
  and no certificate on VentaIQ's side, so it works without the Traefik setup.
- **Once live:** blog pages, the blog index and posts say `https://company.com/blog/…` is the
  main address (canonical, JSON-LD, Open Graph); post links in publishing, the RSS feed and
  IndexNow (key at `/blog/indexnow.txt`, which covers `/blog`) use it. The VentaIQ copy is not
  redirected (the company's server fetches it). The blog gets its own sitemap at
  `company.com/blog/sitemap.xml` (to add in Google Search Console), and the VentaIQ site's
  sitemap leaves the blog out.
- **On company.com/blog** the header shows the company's domain (back to their home page) and
  "Blog"; links to other VentaIQ pages (products) keep their VentaIQ address.
- Limits: the company's own site must not use `/_next/` itself (a site built with Next.js);
  then blog.company.com is the option. Visits, WhatsApp clicks and enquiries count as usual
  (the API accepts calls from any domain).

Not built yet: the embed (a last resort). Also: a live own domain shows in Google Search through
the owner's own Search Console (G7.4); VentaIQ's own Search Console only covers VentaIQ addresses.

The plan as written:

## G11.6 The blog on the company's own domain (any website)

For businesses whose website can't take posts through an API (custom-built, Squarespace etc.),
the VentaIQ blog can appear on their own domain:

1. **Subfolder — company.com/blog (best for Google):** the company's server forwards `/blog` to
   VentaIQ. VentaIQ gives copy-paste setup for Cloudflare (a Worker or rule), Nginx, Apache,
   Vercel and Netlify, checks it works, and then serves the blog with the company's domain in
   all links, canonicals and the sitemap.
2. **Subdomain — blog.company.com:** one DNS record (CNAME) to VentaIQ; VentaIQ verifies it and
   gets the certificate. This is the custom-domain work waiting since G9.4 (hosting decision:
   Coolify/Traefik Let's Encrypt per domain, or Cloudflare for SaaS).
3. **Embed (last resort):** a script that shows the blog inside a page. Google may not count it
   as the company's content, so it is offered only when 1 and 2 can't be done.

In each case the blog keeps the business's header, a "Back to company.com" link and its tracked
WhatsApp buttons.

**Effort:** subfolder 1 week; subdomain 1.5–2 weeks after the hosting decision.

---

## Order

1. **G11.1 clean editor** and **G11.2 selection and linking** together (2.5–3 weeks): what the
   owner sees every day.
2. **G11.4 publish flow and main address** (1.5–2 weeks): fixes the duplicate-copy problem and
   makes "publish everywhere" one click.
3. **G11.3 guided writing** (1 week).
4. **G11.5 platforms:** Ghost, Blogger, Medium, LinkedIn first; Webflow; Wix after its app review.
5. **G11.6 company domain:** subfolder first; subdomain after the hosting decision.

## Decisions needed

1. **Main address default:** the company website when one is connected (suggested), or always
   the VentaIQ site?
2. **Publishing directly on WordPress/Shopify:** allow it as an option (draft stays the default)?
3. **Wix:** list a VentaIQ app on the Wix App Market (needed for its API; review takes time)?
4. **Custom domains:** decided: Traefik on Coolify (Let's Encrypt), see G11.6.
5. **Simple mode** as the default for new users?
6. **WhatsApp "new article" messages:** only to customers who agreed to news. OK?
