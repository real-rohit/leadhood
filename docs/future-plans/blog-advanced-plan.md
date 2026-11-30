# G10: Advanced blog — SEO, AI writing, images and preview (plan)

The G9 blog works, but next to WordPress with Yoast or Rank Math it is basic. A business that
sends a post to its own WordPress site sees Yoast report 14 problems (no focus keyphrase, no SEO
title or meta description, no images, no internal or outbound links). This plan brings the editor
to the level of the best SEO plugins, adds an AI writing assistant inside the editor, fixes
images end to end, and adds a true preview.

## What we found (why images "don't get added")

1. **Send to WordPress (G9.7) sends text only.** The cover is not uploaded as the WordPress
   featured image, photos in the text are not added to the WordPress media library (so they have
   no alt text, title, caption or description there), and Yoast/Rank Math fields stay empty.
   This is what the screenshots show.
2. **Only `https` images are kept.** The blog's safety filter drops any image whose address is not
   `https`. Photos stored at an `http` address are removed silently when the post is saved.
   *To check on prod (read-only):* the `url` of recent marketing-library photos, and whether
   saved posts lost their `<img>` tags.
3. **No upload in the editor.** Photos can only be picked from the marketing library, so a
   photo has to be uploaded somewhere else first. The editor gives no way to set alt text, a
   caption or a title per photo.

## What the SEO plugins do (Yoast, Rank Math, AIOSEO / SEOPress)

| Area | What they offer | VentaIQ today |
|---|---|---|
| Keyphrase | Focus keyphrase, plus related keyphrases and synonyms (Yoast Premium, Rank Math up to 5) | None |
| Title and description | SEO title and meta description with variables (`%title% %sep% %site%`), pixel-width counters, AI "Generate" | Plain fields with character counters |
| Slug | Editable, keyphrase check, stop-word removal | Editable |
| Snippet preview | Google desktop and mobile preview | A simple Google preview |
| Social preview | Separate Facebook/X/WhatsApp title, description and image | Cover only |
| SEO analysis | About 20 checks with red/orange/green and a score: keyphrase in title (near the start), meta, slug, introduction, subheadings, image alt; keyphrase density; text length; internal links; outbound links; images; keyphrase used in another post; title width; one H1 | None |
| Readability | Sentence length, paragraph length, subheading distribution, passive voice, transition words, consecutive sentences, Flesch reading ease | None |
| Schema | Article/BlogPosting, FAQ, HowTo, Product; breadcrumbs | BlogPosting, Breadcrumb (G9.1) |
| Advanced | Canonical URL, noindex/nofollow per post, cornerstone content, primary category | None per post |
| Links | Internal link suggestions, link counter, orphaned-content finder | None |
| Images | Alt text checks, auto alt, image SEO | Alt = photo name |
| Content AI (Rank Math) | Suggested keywords, questions, length and links from the top Google results; a content score | Ideas and drafts (G9.2), no in-editor help |
| Other | Redirects, 404 monitor, sitemaps, Search Console data per post | Built (G9.4, G9.6) |

## The plan

### G10.1 Images that always arrive — built

What was built:
- **Upload in the editor:** the Photo button (upload first, library below), drag and drop, and
  paste. Each photo goes into the marketing library (tagged `blog`), up to 10 MB, as JPG, PNG,
  WebP or GIF.
- **Photo details panel** (shown when a photo is selected): alt text (with a "missing" hint),
  title, caption, description, size (normal / wide / full width) and position (left / centre /
  right). Photos are saved as `<figure data-size data-align><img …><figcaption>`. The public site
  shows the size, position and caption.
- **Cover:** upload a cover, its own alt text (`site_posts.cover_alt`, migration 0251), and a
  warning when the photo can't be loaded.
- **No silent loss:** https photos and photos from VentaIQ's own media address are kept; any
  other photo is removed with a warning on save ("1 photo was removed: its address is not
  secure").
- **Send to WordPress:** the cover and every library photo in the text are uploaded to the
  WordPress media library with alt text, title, caption and description. The cover becomes the
  featured image, and the text points at the WordPress copies. If the user may not upload, the
  text still goes and the owner is told why. At most 15 photos, 8 MB each, 40 MB in all.
- **Shopify:** unchanged (the cover is the article image; photos in the text stay linked from
  VentaIQ).

Plan as written:

- **Upload in the editor:** drag and drop, paste or the photo button. Each upload goes into the
  marketing library automatically, so it can be reused.
- **Photo details panel:** alt text, title, caption (shown under the photo) and description, the
  same four fields as WordPress. Plus size (full / wide / normal) and alignment.
- **Cover:** upload or pick, alt text, focus point, and a warning when the photo can't be loaded.
- **Never lose a photo silently:** save the photo's proper `https` address; if an image would be
  removed, say so in the editor instead of dropping it.
- **Send to WordPress:** upload the cover and every photo to the WordPress media library with
  their alt text, title, caption and description. Set the cover as the featured image, and point
  the text at the WordPress copies. This needs the "upload files" permission (Editor or
  Administrator user).
- **Send to Shopify:** the cover is already sent; also send the photos in the text to Shopify
  Files, with alt text.

### G10.2 SEO panel, Yoast/Rank Math level — built

What was built (under the editor, replacing the small Google card):
- **SEO tab:**
  - focus keyphrase, with suggestions from Search Console and the AI draft's target;
  - up to 4 related keyphrases;
  - SEO title with insertable parts (Title, Separator, Site name: `%title% %sep% %site%`), a
    width bar in pixels (about 600px) and counters;
  - meta description with a 120–156 bar;
  - address with "Shorten" (drops filler words);
  - Google preview on desktop and mobile;
  - checks grouped as Problems / Improvements / Good results.
- **SEO checks:**
  - keyphrase set and length;
  - keyphrase in the SEO title (better at the start), meta, address, first paragraph and
    subheadings;
  - keyphrase density 0.5–3% and in photo alt text;
  - keyphrase already used by another post;
  - related keyphrases in the text;
  - text length (600+), links to own pages, links to other sites, photos;
  - title width, meta length, address length.
- **Readability:** sentence length, paragraph length, text between subheadings, sentences starting
  the same way; for English also passive voice, transition words and reading ease. Hindi and
  Hinglish are detected and get only the checks that work for them.
- **Social tab:** share title, description and photo, with a share-card preview.
- **Advanced tab:** main address (canonical, https only), noindex, nofollow, cornerstone.
- **Scores:** SEO and readability scores (green 70+, orange 40+, red) in the panel. The blog list
  has an SEO column. Publishing with an SEO score under 40 asks "Publish anyway?" and never
  blocks.
- **Public pages:** they use the filled-in title template, the share title, description and
  photo, the canonical address, and `robots` noindex/nofollow.
- **Storage and tests:** the settings are kept in `site_posts.seo` (no migration). The checks live
  in `frontend/src/lib/seo-analysis.ts`, tested by `npm run test:seo`.
- **Not in this step:** AI "Generate" and "Fix with AI" buttons (G10.4), schema type and primary
  category (with the FAQ block and categories, G10.3).

Plan as written:

- **Focus keyphrase,** plus up to 4 related keyphrases or synonyms. Suggestions come from Search
  Console (searches the site is close to winning) and the post's own topic.
- **SEO title and meta description** with variables (title, site name, separator, city,
  product), width in pixels as Google measures it, and an AI "Generate 3 options" button.
- **Slug** with a keyphrase check and stop words removed.
- **Previews:** Google on desktop and on mobile; a WhatsApp/Facebook card (own title,
  description and image).
- **SEO score** (0–100, red/orange/green) with the checks listed above, each with a "how to fix"
  line and, where it makes sense, a **Fix with AI** button. Three of the checks:
  - "keyphrase already used": another of the business's posts targets the same search;
  - "no internal links": suggests posts, products and pages to link;
  - "no images": opens the photo picker.
- **Readability score:** full checks for English; for Hindi and Hinglish, only the ones that
  still make sense (sentence and paragraph length, subheadings).
- **Advanced:** canonical URL, noindex/nofollow for this post, cornerstone content, primary
  category, schema type (Article, FAQ, HowTo; FAQ data is made from the FAQ block automatically).
- The **checklist before publishing** shows the score, readability, missing alt text and "Fill
  in" lines. Publishing with a red score asks "Publish anyway?" but never blocks.

### G10.3 A better editor — built

What was built:
- **New blocks:** small heading (H4), table (add/delete rows and columns, header row), tip /
  warning / note / key-takeaways boxes, FAQ block, photo gallery (2 or 3 per row), YouTube video
  (privacy-friendly youtube-nocookie address), WhatsApp button, divider, and a **product card**.
  - The product card stores only the product; the site fills in the **live** price, photo and an
    "Ask about …" button when the page is shown. A product taken off sale disappears from the post.
  - WhatsApp buttons (also in product cards) go to the post's tracked WhatsApp link (G1), so the
    enquiry counts for the post.
  - The FAQ block becomes FAQPage data for Google (with the G9.4 page FAQs).
- **"/" menu and an "Add block" button** list every block. Markdown shortcuts (`##`, `-`, `1.`,
  `>`, `---`) work as before. A bar above the text shows the controls for the block the cursor
  is in.
- **Clean pasting** from Google Docs and Word: their fonts, colours and sizes are dropped; real
  bold and italic stay (Google Docs' "everything is bold" wrapper is removed). Tested by
  `npm run test:paste`.
- **Autosave and history:**
  - Drafts and scheduled posts save themselves 4 seconds after typing stops. A live post is only
    saved on purpose, because saving changes the site (the server refuses an autosave of it).
  - Each save keeps a version (`site_post_revisions`, migration 0253). Saves by the same person
    within 10 minutes make one version; publishing and restoring always start a new one; the
    newest 50 are kept. Posts from before this keep their old text as the first version.
  - History shows each version's text; "Restore" puts it in the editor as unsaved changes.
- **Links:** the link box lists the business's own pages, live posts and products (products link
  to the page that shows them). Links to other sites have "new tab", "nofollow" and "sponsored"
  switches. Links within the site never get nofollow (before this, the editor added nofollow to
  every link; posts are fixed when saved again).
- **Category, author profiles, table of contents:**
  - A primary category per post (with its own page, `/blog/category/<name>`, in the breadcrumb and
    as `articleSection`). Tags stay.
  - Author profiles (`site_authors`): name, role, short bio and photo, shown in a box under the
    post and sent to Google as a Person. Deleting an author keeps their name on their posts.
  - A table of contents switch: headings get anchors, and the list shows at the top when the post
    has at least two headings.
  - The "Updated" date already shows when a post changed after it was published.
- **Schema type** (Advanced tab): Blog post, Article or News.
- **Not in this step:** an "example from the business's own work" AI action (G10.4 leftover) and
  re-cleaning old posts' links without a save.

Plan as written:

- **New blocks:** H2–H4, table, tip or warning box, key-takeaways box, FAQ block, image gallery,
  YouTube video, WhatsApp button, divider, and a **product card** from the CRM showing the live
  price and photo.
- **Table of contents,** made from the headings automatically (optional per post).
- **"/" command menu** and markdown shortcuts (`##`, `-`, `>`). Clean pasting from Google Docs
  and Word.
- **Autosave and history:** saved every few seconds; earlier versions can be seen and restored.
- **Links:** a link picker for the business's own posts, products and pages. Outbound links get
  nofollow and sponsored switches.
- **Categories and author profiles:** a primary category plus tags. Author profiles have a photo,
  a short bio and experience, which is what Google looks for (E-E-A-T). A "last updated" date
  shows on the post.
- Built on TipTap's free (MIT) extensions only: table, YouTube, placeholder, character count,
  typography. No paid TipTap Pro.

### G10.4 AI writing assistant inside the editor — built

What was built:
- **Select text → AI button** (it shows just below the selection): simpler, shorter, longer,
  friendlier, fix grammar, translate to English / Hindi / Hinglish, make a list, continue writing.
- **Writing assistant card** next to the SEO panel: suggest headings (H2s), write the intro or
  the conclusion, make an FAQ, make a TL;DR, suggest links.
- **SEO panel:** "Suggest" on the focus keyphrase, "Generate" on the SEO title and meta
  description (3 options each, "Use" puts one in the field), and **Fix with AI** on failing checks
  (no keyphrase in the intro → new intro, no subheadings → headings, no links → link suggestions).
- **Photo alt text with AI** in the photo details. It reads the photo, so it needs a Gemini key.
- **Nothing changes without the owner:** each result opens in a box first, with Replace selection
  / Insert below (or at the start / end) and Copy. Nothing is saved until the owner saves.
- **Checks on every result:** numbers that are in neither the owner's text nor the CRM facts are
  listed as "check these numbers" (counts 1–9 don't count), and stock phrases (built-in list plus
  the business's banned phrases) are listed too.
- **Link suggestions** cost nothing: they match words against the site's live posts and published
  pages, and cornerstone posts come first.
- **Cost:** 200 assistant actions per business per month (Redis counter
  `blog:assist:<org>:<YYYY-MM>`; an action only counts when it succeeds), and every action also
  goes through the marketing AI budget (`marketing_blog_assist`). API: `sites/me/blog-assist`.
- **Not in this step:** "add an example from the business's own work" (needs past jobs/photos as
  facts; with G10.3 blocks).

Plan as written:

- **Select text → AI menu:**
  - rewrite: simpler, shorter, longer, friendlier;
  - fix grammar;
  - translate English ↔ Hindi ↔ Hinglish;
  - make it a list;
  - add an example from the business's own work;
  - continue writing.
- **Side panel actions:**
  - suggest an outline (H2s);
  - write the introduction or the conclusion;
  - make an FAQ from the post;
  - make a TL;DR summary;
  - suggest the keyphrase;
  - write SEO title and meta description options;
  - write alt text for photos (it reads the photo);
  - suggest internal links.
- **Fix with AI** on failing SEO and readability checks.
- **Same grounding as G9.2:** prices and numbers only from the CRM (anything else becomes a
  "Fill in" line). Stock phrases are blocked. The AI never publishes.
- **Cost:** counts toward the marketing AI budget, with a monthly cap on assistant actions.

### G10.5 Preview — built

What was built:
- **Preview button** in the post editor. It opens a full-screen preview of the post exactly as it
  will look on the site (the site's theme, menu, footer and WhatsApp button), **including unsaved
  changes**. The server cleans the changes like a save but saves nothing.
- **Desktop and phone:** the preview runs in a frame, so the phone view uses the site's real
  phone layout. It refreshes shortly after each change and always shows the "unpublished draft"
  bar.
- **Share a preview link:**
  - Anyone with the link can see the saved post for 7 days, before it is published
    (`/blog-preview/<token>`). It is never indexed (noindex, nofollow, and disallowed in
    robots.txt).
  - The link has a random key (`site_posts.preview_key` / `preview_until`, migration 0252).
    "Stop sharing" ends it at once; a new link replaces the old one.
  - An expired or stopped link shows "This preview link has ended".

Plan as written:

- **Live preview** with the site's own theme, on desktop and mobile, next to the editor or full
  screen, including the cover, table of contents and WhatsApp button.
- **Shareable preview link** for a draft (expires after 7 days), to send to a partner or
  customer on WhatsApp before publishing.

### G10.6 Send to WordPress and Shopify with all SEO fields — built

What was built:
- **WordPress:** the post goes with its slug, category and tags (made on WordPress when missing),
  its photos and featured image (G10.1), and its SEO fields:
  - **Rank Math:** SEO title, meta description, focus keyphrase, canonical, share title and
    description, noindex/nofollow (`/rankmath/v1/updateMeta`).
  - **Yoast:** the same fields as post meta. They stick only when the site has opened Yoast's
    fields to the API (the G7.3 snippet); VentaIQ reads them back and says which didn't go.
  - The title template's variables become the plugin's own (`%site%` → `%sitename%` /
    `%%sitename%%`), so the site fills in its name.
  - No SEO plugin: the post still goes, and the owner is told to paste the SEO fields by hand.
- **Shopify:** handle, tags (the category becomes a tag: Shopify blogs have none), and the SEO
  title and description as the article's `global.title_tag` / `description_tag` metafields.
  The owner is told that the keyphrase, canonical and noindex have no place there.
- **Sending again updates the same article** (WordPress post / Shopify article) and keeps its
  status there; photos already uploaded are not uploaded again. A post deleted there gets a new
  draft. The post keeps one record per article (`site_posts.shared`).
- **Status:** the editor shows whether the copy is a draft, published (with a "View it" link) or
  deleted on the business's site (looked up when the post is opened, at most every 5 minutes),
  and which SEO fields went over. Sending to a post that is live there asks first.
- **The G10.3 blocks go over as plain HTML:** product cards are filled in from the CRM, and
  WhatsApp buttons point at the post's tracked link.

Plan as written:

- **WordPress:** the photos (G10.1), focus keyphrase, SEO title, meta description, slug,
  canonical and social fields go into Yoast or Rank Math, whichever the site uses. The connection
  already detects it and writes these fields for the website fixes (G7.3). Categories and tags
  become WordPress categories and tags.
- **Sending again updates the same draft** instead of making a new one, and VentaIQ shows
  whether it was published there.
- **Shopify:** SEO title and description go to the article's SEO fields.

### G10.7 Measure and improve — built (content score not built: needs the paid API decision)

What was built:
- **Per post** ("How this post is doing", on published posts):
  - Google clicks in the last 4 weeks and the change from the 4 before;
  - Google clicks by week and the post's place on Google for its focus keyphrase by week, 12
    weeks (two small charts, one scale each; 1 = top). A search counts for the keyphrase when it
    is the keyphrase or has all its words and at most two more;
  - views, enquiries and sales (from the tracked WhatsApp link);
  - links in from other posts (listed), links to own pages and to other sites;
  - other posts set to the same focus keyphrase.
- **"Fix older posts"** on the blog page:
  - **losing clicks:** 10+ Google clicks in the 28 days before, and 30% fewer in the last 28;
  - **same keyphrase:** live posts set to one focus keyphrase (Google's own competing pairs stay
    in the G9.6 search card);
  - **no links from other posts** (orphans), when the blog has 2+ live posts.
- **Link counter** column on the blog list: links in / out of each live post (orange when no post
  links in). Links to the site's own address count as internal; the WhatsApp button doesn't count.
- Numbers come from the G9.6 Search Console rows (`search_console_stats`, kind `pq`) — the
  business's own Search Console, else VentaIQ's. No new tables. API: `sites/me/blog-editor/health`
  and `sites/me/blog-editor/posts/:id/performance`.

Plan as written:

- **Per post, from Search Console (G9.6):**
  - position for the focus keyphrase over time;
  - clicks and click rate;
  - enquiries and sales.
- **Fixing older posts:**
  - **content decay:** a post that is losing clicks;
  - **keyphrase cannibalization:** two posts competing for one search;
  - **orphan posts:** no other page links to them;
  - **link counter:** links in and out of each post.
- **Optional content score against the top Google results** (Rank Math's Content AI). It needs a
  paid search-results API (for example DataForSEO); see the decisions below.

## Order and effort

1. G10.1 images (3–4 days) — the bug, first.
2. G10.2 SEO panel (1–1.5 weeks).
3. G10.5 preview (2–3 days).
4. G10.4 AI assistant (1 week) — built.
5. G10.3 editor blocks, history and links (1–1.5 weeks) — built.
6. G10.6 WordPress/Shopify SEO sync (3–4 days) — built.
7. G10.7 measuring (3–4 days; the content score only if approved) — built, without the content score.

G10.1, G10.2 and G10.5 together answer the screenshots and can go live first.

## Decisions needed

1. **Content score against Google's top results** needs a paid search-results API (per search,
   roughly ₹1–2 each). Add it, or keep the score to our own checks?
2. **AI assistant cap:** a monthly number of assistant actions per business (suggested 200)
   within the marketing AI budget?
3. **WordPress photo upload** needs an Editor or Administrator user with "upload files". OK to
   ask for that when connecting?
4. **Readability in Hindi/Hinglish:** only the language-neutral checks (sentence and paragraph
   length, subheadings). OK?
5. **Publishing with a red SEO score:** warn and allow (suggested), or block?
