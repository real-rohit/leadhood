# Professional Vendor Suite — plan (2026-11-04)

Base: build from a fresh `origin/master` worktree. The main checkout is 283 commits behind origin/master.

## What is wrong today (prod data, Stone eXpert)

- **289 vendor profiles; about 47% are real vendors.** The sample had 62 profiles: 40% goods vendors and 6% service vendors. Another 31% were clearly wrong: auto-replies, promo blasts, buyers asking rates, bot echoes, a franchise enquiry and tech support. The rest (22%) had no messages or were unclear.
- **163 of them came from a sweep on 2 Nov.** The sweep turns every chat labelled "Type: Vendor" into a vendor, including closed leads (93) and second leads on the same chat (26 duplicate chats). Only 1 of the 163 has a product.
- **No product extraction.** The AI fills a vendor's products only while it is replying in collect mode. Nothing reads the old chat, photos (2,012), PDFs (90), call transcripts (404 calls, 110 vendors) or websites.
- **Vendor photos are stored but never embedded or described.** Search by photo is not possible.
- **Customer photo matches are never saved**, so an agent can't see stock matches or vendor matches in the chat.
- **Vendor tasks are blocked.** The vendor guard stops tasks and follow-ups, and `create_task` on a vendor moves the vendor lead's owner to the agent.
- **The UI lacks basics:** offset pages, no infinite scroll, stat cards that count only the current page, no review screen, no photos, fields that can't be edited, search without a delay (debounce), and a mobile app behind the web.
- **Backend gaps:**
  - Any agent can call `/vendors/*`, phone numbers included, even without the Vendors page.
  - Soft-deleted leads still show as vendors.
  - The enrichment step retries failures forever.
  - Media gets duplicated on re-record.
  - Re-adding an offering drops its new details.

## A. Mark vendors correctly (vendor check)

1. **Sweep fix.** Only open leads, the newest lead per chat, de-duplicated by phone (last 10 digits). Chats with the "Type: Vendor" label and leads with the vendor customer type are both covered.
2. **AI vendor check (`vendor_verdict`).** The AI reads the chat, the call transcripts and the photo captions. Its verdict is one of `goods_vendor | service_vendor | buyer | auto_reply | spam | peer_business | unclear`, with a confidence and a one-line reason with evidence. A cheap pre-filter runs first, without AI:
   - the same text repeated (auto-reply)
   - Auto-Reply / Greeting Sender / Junk labels
   - the `auto_reply_bot` customer type
   - the "customer" text is our own bot's text (echo)
3. **New profile fields:** `status` (`active | needs_check | suggested_remove | removed`), `verdict`, `verdict_reason`, `verdict_at`, `source` (`chat | label | customer_type | group | capture | import | manual`).
4. **No automatic removal.** Wrong ones go to a review list, "AI says not a vendor". Each entry shows its evidence and has a one-tap or bulk "Not a vendor" (which clears the label and the type). People decide.
5. **Merge duplicates:** two profiles with the same phone become one vendor.
6. **One-time run on all 289**, with a dry-run count first.

## B. AI finds what each vendor sells (vendor profiler)

- **A queue job `vendor-profile`, one per vendor, debounced.** It reruns when a new message, photo, PDF, transcript or website arrives.
- **Sources:** chat text, photo captions, PDF rows, call transcripts (hooked to `assistant.call_transcribed` for vendors) and the website.
- **Output:**
  - Offerings: name, category (linked to our categories), grade, sizes, thickness, rate, unit, currency, quantity, plus evidence (message / call / page / link) and confidence.
  - A one-line vendor summary ("Sells Alaska Gold, Kashmir White slabs; Kishangarh; rates from ₹…").
  - Main categories.
- **Rates keep a date** (`quoted_at`), so the latest rate and "rate is X days old" can be shown.
- **People's edits win.** Confirmed or edited offerings are never overwritten by AI.

## C. Vendor photo library with embeddings

- **New table `vendor_media`:**
  - who / what: vendor, offering?, storage key, mime, `source` (`chat | group | catalogue_pdf | website | upload`), source ref (message id / page no / url)
  - AI fields: `ai_caption`, `ai_product_name`, `ai_tags`, and `product_name` / `caption` edited by the user
  - status: `ai | edited`, `embedding vector(3072)`, `embedded_at`, attempts, error, hash (dedupe)
- **Each photo:** the AI describes it (photo reading model) and suggests the product name. Then a Gemini image embedding is made, in the same space as our product photos.
- **Users can edit** the product name and caption, link a photo to an offering, or add and delete photos.
- **Search vendors by photo (web + app):**
  1. Upload or take a photo.
  2. Find the nearest vendor photos.
  3. Group them by vendor and show the vendor list with the matching photos.
- **Fixes:** at most 3 tries per photo with backoff (no retrying forever), a spend-cap check, and `DISABLE_BACKGROUND_WORKERS` respected.

## D. Catalogue intake (photo, PDF, website)

- **Photos** sent in a vendor chat are added to the library straight away.
- **PDFs:** a new library, `mupdf` (WASM, no system install, light), pulls out the embedded images and renders the pages. Gemini reads the PDF for its product rows and their page numbers, and each photo gets the product name from its page.
  - Limits: 60 pages and 25 MB, with larger files cut down to those limits.
- **Website link:**
  - The existing `safe-fetch` + `page-extract` read the home page plus up to 10 product or gallery pages on the same site.
  - Chromium (Puppeteer, already in the image) runs only when a page is empty without JavaScript. It opens one page at a time with a 20 s timeout.
  - Product images of 300 px or more are kept, then de-duplicated.
- **Triggers:**
  - automatically, when a vendor sends a photo, PDF or link in chat
  - by hand, with "Add catalogue" on the vendor page (upload or paste a link) and in the app
- **Every catalogue keeps a status:** reading → N products, M photos found / failed (with reason).

## E. Add vendor products from a WhatsApp group

- **A new group action type, "Add vendor products" (`vendor_intake`).** It uses the same draft flow as Create product. A team member posts photos, details and the vendor's phone number in the group set to this action.
- **The bot then:**
  1. finds the vendor by phone, or creates a lead and vendor (foreign numbers stored as "+digits")
  2. saves the photos to the library (embedded) and the offerings
  3. replies with one line in English, for example "Saved 3 products and 5 photos for Rolex Marbles."
  4. allows undo and reply-to-edit, like products do
- **A PDF or link posted in the group goes to the catalogue intake** (section D) for that vendor.

## F. Vendor matches under a customer photo (agents only)

- **Every customer photo is matched,** even when the AI is off for that chat. The result is saved on the message: `metadata.photoMatch` = stock matches with distance.
- **When our stock has no good match** (nothing found, or every match is too weak), the photo is matched against vendor photos and offerings. The result is saved as `vendorMatches`: vendor name, city, matched product, thumbnail and score. **No phone number is stored.**
- **Web + app:** under that photo, a small panel "Possible suppliers (only your team sees this)". Tapping a vendor opens the vendor page.
- **Server gate:** `vendorMatches` is stripped from the messages API for anyone without the Vendors page, and never reaches the AI prompt. The existing phone-leak guard stays.
- **One tap "Ask vendor"** opens that vendor's chat with a ready message ("Do you have this? Rate and stock?" plus the photo) for the agent to send.

## G. Vendor outreach tasks (campaigns)

- **"Ask for catalogue" campaign:**
  1. Pick vendors by filter (no catalogue, no chat or imported, category, city) or by selection.
  2. Choose one or several agents. Work is split evenly; each agent gets their own vendors.
  3. Set a due date and a message template.
- **Creates tasks of the new kind `vendor_outreach`:**
  - The vendor guard lets this kind through.
  - The lead owner does not change (fixes the reassign side effect).
  - Each task has: Call, Chat, "Send catalogue request" (template), and outcomes: catalogue received / no answer / not interested / wrong number.
- **Auto done:** when the vendor sends a photo, PDF or link, the task closes itself as "catalogue received" and the profiler runs.
- **Campaign progress:** total, done, catalogue received, pending per agent. A Tasks board filter by campaign.
- **Optional repeat:** "refresh catalogue every 90 days".

## H. Professional vendor suite UI (web + mobile, same features)

- **Header:**
  - Stats for the whole org: vendors, with products, with photos, needs review, AI says not a vendor, open outreach.
  - Buttons: Photo search, Add vendor, Outreach campaign.
- **Tabs:** All · Needs review · AI says not a vendor · Campaigns.
- **Category chips with counts** (Granite, Marble, Tiles, Transport…) taken from the vendors' offerings.
- **Filters:**
  - Search, with a 400 ms delay.
  - Product (hybrid match, ranked by match), city, kind, offering status, has catalogue / has photos / no chat.
  - Sort: last contact, most products, newest rate, name, best match.
  - Filters are kept in the URL.
- **List:**
  - Infinite scroll with cursor paging. Mobile: scroll near the end loads more, and pull to refresh.
  - Each row or card shows: name, verdict badge, a photo strip (4 thumbnails), product chips, latest rate, city, last contact, catalogue status, and quick Call / Chat / Lead.
- **Vendor page (web drawer + full page; app screen with tabs):**
  - Profile (all fields editable), AI summary, products (with photos), photo library grid (edit the AI name), catalogues (status), evidence (chat lines, calls), tasks, "Add photos / catalogue / link".
- **Bulk actions:** verify, not a vendor, start outreach, export CSV.
- **Keep the existing rules:**
  - i18n English / Hinglish / Hindi for every new string
  - an MCP tool for every new action
  - an MCP hints button on the page
  - design tokens only (no colour literals)
  - Vendors page access checked on the server too

## Suggestions added beyond the owner's ask

1. **AI vendor check + review list** for wrongly marked vendors (section A). People confirm; nothing is deleted automatically.
2. **Rate with date + compare vendors**: for one product, see all vendors, their latest rate and how old it is.
3. **Duplicate merge**: one vendor, many numbers or chats.
4. **"Also in our stock"**: when a vendor product matches our catalog, show it, so we don't buy what we already have.
5. **Privacy gate on the server**: vendor phones and matches only for people with the Vendors page.
6. **Cost guard**: a per-org switch for vendor AI processing plus a daily photo/page limit. The one-time backfill shows its cost first.
7. **Catalogue refresh reminder** after 90 days.
8. **"Ask vendor" from the customer chat**: one tap to the vendor chat with a draft.

## Cost estimate (one-time backfill, Stone eXpert)

- About 2,000 photos: caption + embedding ≈ $1–2.
- 289 vendor checks + product extraction from chat and transcripts on the medium model ≈ $2–4.
- 90 PDFs ≈ $1–2.
- **Total under about $8.** After that, it runs per new photo or message.

## Delivery

- Built in one fresh worktree from origin/master: backend, then web + mobile (same features), plus i18n and MCP.
- Tested on the local DB with gemini-3.1-flash-lite + gemini-embedding-2.
- Then merged straight to master. The APK is built by CI on push.
- Then the prod backfill: dry-run counts first, then run with the owner's OK.
