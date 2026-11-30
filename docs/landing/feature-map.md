# VentaIQ feature map (for the landing page and marketing)

Built 2026-11-12 from the code (backend modules, ~150 web pages, mobile app, Chrome extension, docs,
~400 MCP tools). Read this before writing any landing or marketing copy: every claim on the site
must match a line here. On/off switches: `backend/src/modules/admin/org-modules.registry.ts`.
Status: **[live]**, **[off by default]** (switched on per org or per member), **[unclear]**.

## A. Sales desk
- AI replies on WhatsApp, Instagram DMs and Messenger; qualifies and hands to a person [live] (`evolution`, `instagram`, `messenger`, `escalations`)
- Rate on request (chat brain v3, fix package F4): a product without a price raises a rate task for the lead's owner (optional line in a WhatsApp group) instead of handing the chat over; the AI sends photos and facts, asks what a quote still needs and keeps answering; a rate the team writes in the chat or in the task remarks is used from then on; optional price ranges from the business's own data [on by default where chat brain v3 is live; Settings → AI → Chat brain v3 → Rate on request; MCP `update_chat_brain_v3_settings`] — skill line 302
- Sizes with units (F4): a thickness stored without a unit is read with the unit the business sets (Settings → Product fields → Units), so "2" = "2 cm" = "20 mm"; not set = said as stored [live once merged]
- Follow-up templates skip known questions (F4): window-closed templates and the missed-task fallback do not send a template that asks what the lead already told us (use, quantity, city, product) or a first question after a quote; automatic follow-ups wait while a chat is handed to the team with an open hand-over task (switch: AI Orchestration → Follow-ups) [live once merged] — skill line 303
- Names that are not names (F4): an email, phone or link in the name field is never used to greet; Data health check "Names that are not names" [live once merged]
- Won notice to the owner: when a linked sale marks a lead Won (or waits for Confirm Won), the owner (or owner + admins) gets an app notice and, with a default notifier number, a WhatsApp: lead, amount (or "amount missing"), product, who sold it, source (form / group entry, proforma, trade deal, mark as customer), lead link; sales within 10 minutes come as one message, each sale once [on by default where the sales ledger is on; Settings → Sales → "Tell me when a sale marks a lead Won"; MCP `update_sales_settings` wonNotice*] — skill line 304
- WhatsApp three ways: WhatsApp Web (QR), official Cloud API, DoubleTick [live]
- WhatsApp Web send safety: deaf-number check (connected but WhatsApp acks nothing → one auto restart + alert, then "scan QR again") and send burst guard (per chat / per number / same text limits; extra sends wait, none dropped) [live, on by default; Social Media → WhatsApp → Send safety] — skill line 234
- WhatsApp Web wrong-phone guard: a QR scanned with a different WhatsApp number than the saved one is unlinked at once (nothing goes out from the wrong number), owners/admins + the number's owner get an alert, the number card shows "Wrong phone scanned" with both numbers [live, always on, WhatsApp Web (QR) numbers only] — skill line 285
- Photo or words → matching product, with an accuracy loop (top-1/top-3, re-tests, synonyms) [live] (`products/product-embedding.service.ts`)
- Teach product search with one tap (chat brain v3 D5): under an AI product suggestion in the inbox and the phone chat, Right / Wrong, it is this one / We do not have this / Not a product request; the same request then gets the corrected product first ("corrected by the owner on …"), wrong ones move down; names customers use become other-name drafts, not-stocked drafts, card fixes; chat signals (team sent another product, customer said not this, visit / proforma / sale) become proposals; Train your AI → Product search queue; MCP `give_product_search_feedback`, `teach_product_search` and more [built, not merged; works only with product search engine v2 switched on]. **Not on the landing page yet**: proposed skill line (sales) "Learns from one tap: mark a product suggestion right or wrong and the same request gets the right product next time" waits for the owner's OK (tracker Parking lot).
- Set up the new AI from your own data (chat brain v3 F5): Settings → AI → Models → "Set up the new AI" drafts the one-page briefing, handbook, business facts (each with the records it came from), limits and shareable numbers from the business profile, sign-up answers, old AI rules, catalogue and prices and a few of the business's best chats; sales or support; nothing changes until the owner presses Go live (shadow or live, share of chats); new workspaces get a draft after onboarding; MCP `draft_new_ai_setup`, `go_live_new_ai_setup` and more [built, not merged]. **Not on the landing page yet**: proposed skill line (manager) "Sets up your AI from your own data: briefing, handbook and facts drafted from your profile, catalogue and best chats, live only when you approve" waits for the owner's OK.
- WhatsApp product cards → lead cart → draft proforma [live; cards are an AI setting]
- AI drafts the proforma at catalogue rates for a person to check (`aiDraftProforma`) [live, opt-in]
- Pricing rules, negotiation limits, objection playbooks, battlecards, offers, escalation rules [live]
  - Discount limit for the whole business, a category or one product (narrowest wins), with a "Which limit applies?" tester (fix package F1; AI Orchestration → Sales limits; MCP `set_sales_policy` scopes + `explain_sales_limit`) — skill line 11
- Ignores good-morning / festival forwards [live] (`tasks/utils/paused-reply-gate.util.ts`)
- Lead routing, escalation pool, late takeover, daily task cap [live]
- Email inbox on your own domain [live] (`email`)
- Playground: why the AI replied (decision trace), log a mistake [live]
- Bot review v2 (fix package F3): AI replies posted as cards in the workspace's WhatsApp support group; new-AI (chat brain v3) cards show the move / stage, handbook topics and products used, the checks and any hand-over; the team replies 1 correct, 2 wrong + the right answer (a lesson an owner approves with "yes" or in AI Training, needs AI training `learningV3` on), 3 give to a person (AI paused + hand-over task); every card carries a picture of the chat (from the customer's first message of the conversation, up to 2 images, internal notes never shown) with a "What the AI knew" box; optional WhatsApp poll; daily new-AI summary card. Set up by each workspace in WhatsApp Groups → Actions → Bot review (owner / admin; reasons, cards per hour, picture, summary, approvers, test card), or by VentaIQ in Support desk → Settings [live once merged] — skill line 295

## B. Follow-ups and nurture
- Follow-up rules with a test run; template follow-ups after 24 h; DoubleTick fallback [live]
- Cold-lead nudges, at-risk buckets, segment campaigns, nurture playbooks, auto "future" [live]
- Broadcasts with AI variants, delivery reports, "Not on WhatsApp" tag [live]
- Promise tracking ("I'll send the rate by 4") [live]

## C. WhatsApp group automation (WhatsApp Web numbers; one action per group, confirm or auto, reply-to-edit/undo)
- Product upload from stock photos (asks for missing fields) [live] (`block-bot/group-action.service.ts`)
- Fill form from text, photos, voice (repeating rows) [live]
- One group fills several forms (extraFormIds): each post is read per form, a form it has nothing for is skipped; one register photo with several blocks becomes one entry per block in each form [live] (skill 286)
- One entry per block: a group post whose unique answer (block number) already has an entry fills / corrects that entry instead of a duplicate; group setting reportMissing ("Tell what is still missing", off by default, Group actions) makes the bot list the empty questions to send later with that block number [live] (skill 287)
- Save first, ask later: in an auto-save group with reportMissing on, an entry with one unclear answer is saved with its clear answers and only the unclear one is asked as a reply to the saved entry ("haan" puts the guessed value in); edits by reply now also change pick-from-list answers (e.g. Slab Quality from a master, new names added when the list allows it); bot answers quote the message they answer; reminders never ask for Remarks/notes or formula answers [live] (skill 295)
- Team answers + reminders: a WhatsApp reply to the bot question about an open entry is read as the answer to that entry, from any team member; with reportMissing on, the group gets a reminder at 11:00 and 17:00 India time listing incomplete entries of the last 7 days and entries waiting for an answer, until filled; a team question or request in a form group (kitne, batao, dikhao, ending in ?) is answered without an @mention; every saved entry says how to change it (reply, or send the block number) [live] (skill 288)
- "Kaam pakdo": messages / voice notes → delegated tasks; "approval chahiye" → help slip [live]
- Group tasks on WhatsApp to the doer and the manager: each task made in a create_task group goes on WhatsApp to the person named (what, given by, gets it done, due) and to the group's "Also send every task to" people (up to 5, e.g. the manager who gets the team's work done); WhatsApp reminders to both before the due time (default 60 min), every 24 h while late, every 2 days for no-date work, until done; these go even in WhatsApp test mode (the owner named the people) [live once merged; the manager is picked per group in WhatsApp Groups → Actions → create_task, MCP `update_group_actions` alsoTellUserIds / remind*] — skill line 305
- Call recordings matched to the call [live]; packing lists with the PDF posted back [live]
- Vendor intake [live]; item updates close chain steps [live]; AI summary of a group [live]
- Open market groups (170–1700 members): "Listen to everyone in the group" (no 100-member list) + vendor intake's "The person who posts is the vendor" + silent mode → every poster becomes a vendor with their photos, products and own WhatsApp number; buying posts and greetings are skipped, the bot never posts there [live, off by default: group AI Actions] — skill line 256
- Group photos readable by the owner's own AI over MCP (`get_whatsapp_group_message_image`): slip photos → forms and entries [live]
- Group reading for the owner's own AI over MCP: `get_whatsapp_groups_digest` (all groups for a time range in one call, counts + last messages, no AI cost) and `get_whatsapp_group_messages` filters (from / to, search, sender, messageType, compact rows) [live] — skill line 295
- AI-native forms (no AI cost: your own AI reads and writes, the app cleans and saves; the group bot already reads group messages and photos into forms): per question AI hint, other names, option words, example, default (today / now), help per language, dependent options; per form AI purpose, examples, rules across answers, duplicate check; new question types time, rating, location; rule-based setup check; industry templates; Operations AI card on the Forms page (MCP tool list full / short). MCP: `get_forms_ai_guide`, `describe_form_for_ai`, `check_form_setup`, `suggest_form_ai_setup`, `update_form_ai_setup`, `list_form_templates`, `create_form_from_template`, `parse_form_values`, `pick_form_for_message`, `messages_to_form_entries`, `get_whatsapp_group_message_images`, `save_group_photo_text`, `get_ops_ai_settings`, `update_ops_ai_settings`; AI employee tool pack `ops_forms_desk` [live] — skill lines 296–299
- **Internal (VentaIQ team only): Support desk** — in the VentaIQ workspace an owner / admin sets a group's AI action to "Provide support for organisation" (a tenant workspace or the VentaIQ team); the support AI answers with that workspace's tools only and raises an escalation when the product needs a code change; FixBot researches it, owners approve / reject (approval WhatsApp group or `/dashboard/support-desk`), FixBot fixes, deploys and reports (`support-desk`, MCP `get_support_desk`, `list_support_escalations`, `decide_support_escalation`, `ask_support_escalation`, `list_support_groups`, `update_support_desk_settings`, `set_fixbot_control`) [built, VentaIQ workspace owners / admins only]. **Not on the landing page**: an internal tool, not a customer feature; no skill line or landing copy.

## D. Social media and WhatsApp Status
- Weekly planner, brand-voice captions, approvals, first-comment hashtags, product tags [live]
- Comment replies, hide/delete spam, comment → lead, mentions [live]
- Hashtag/account discovery, competitor watch, account audit, best time, weekly brief [live]
- Daily WhatsApp Status per number, who replied, copy to IG/FB stories [live]
- Comment queue and LinkedIn queue: AI drafts, a person posts from the extension [live]
- QR and number campaigns with lead counts; offers [live]

## E. Meta ads
- Click-to-WhatsApp and lead-form drafts from a brief, AI copy, publish after approval [live]
- Recommendations, optimiser with caps, morning check, undo for every change [live]
- ROI/ROAS per campaign/ad set/ad, speed-to-lead, hot-lead score per ad, ad playbooks [live]
- Conversions API (stages, InitiateCheckout on PI sent, Purchase) [live]
- Lead forms → leads + WhatsApp auto-reply [off until switched on]; audiences, lookalikes, catalogue sync [live]
- Lead quality in the campaign builder: "Quality leads" = Meta Conversion leads (learns from CRM stages; needs the
  Conversions API on with a dataset, then it is the default), Audience Network off by default, people who live in the
  area only, tips on the review step [live] (`meta-ads-manager/meta-campaign.util.ts`)
- AI ad copy says who the offer is for (price, minimum order, area), no "free" bait; English or Hindi [live]
- Lead forms for quality: Higher intent review step (default), multiple-choice questions, intro with price / area,
  thank-you button to the WhatsApp chat, hidden from people outside the ad audience, optional SMS phone check,
  Hindi field labels [live] (`leadFormPayload`)
- Junk form leads marked spam (fake name, same phone 3+ times in 24 h, outside the service areas the owner sets)
  and sent to Meta as Disqualified; also fake numbers, numbers confirmed not on WhatsApp, and leads that never
  reply after 2–5 days (default 3, can be switched off) while they made no progress [live]

## F. Content studio
- AI product photos (room scenes) with dry-run cost; logo on shared photos [live]
- Free template product videos [live]
- Video Studio: AI script, webcam or phone teleprompter, faceless with cloned or stock voice, AI edit, B-roll, captions, music, timeline, hand-off to posts/Status as a draft or Publish now (owner/admin posts at once, others go to approval; MCP studio_handoff_project publishNow) [live] (`/features/ai-video-studio`, Superpowers card "Business videos from one line")
- Video Studio edit quality: before the AI edit the person picks High quality, Medium quality or Fast & low cost (no model names shown); the cost estimate follows the pick. A Super Admin sets which AI models each quality uses (System Console → AI platform → Edit quality: script model, edit plan model, picture model, AI video engine such as Higgsfield or a Studio tier) [live] (MCP studio_set_edit_quality) — skill line 280
- Video Studio start box: describe the video or paste your own script (spoken word for word, AI only plans scenes), pick the language (English, Hinglish, Hindi), attach photos / clips as the background or to show in the video [live] (MCP studio_agent_start userScript / language, studio_add_project_asset)
- Video Studio on the phone, step by step: New video opens six ways as cards (speak myself, a video I already have, my AI avatar, ready-made presenter, no face, full AI) with time and cost, then the topic, then "Preview + edit": the video on top and the AI Employee chat below (tap a suggestion, type or speak; changes that spend credits ask first; Undo) [live in the app; Studio module on] — skill line 281
- Video Studio live progress: after "Make my video" (phone) or "See live progress" (web), a page lists every step of the AI edit and the render with the time it took, the pictures / clips / new background / music it used as small previews, the overall % and the time so far [live; Studio module on] (MCP studio_get_activity) — skill line 284
- HeyGen digital twin from a video: Studio → My avatars → Add an avatar → Video; 30 s – 5 min of the person talking, uploaded straight to storage, sent to HeyGen create_digital_twin, HeyGen consent link for the person (24 h); trained twin shows in the HeyGen avatar list [needs HeyGen connected, uses a HeyGen avatar slot; owner/admin] (MCP create_heygen_digital_twin / list_heygen_digital_twins) — skill line 258. Start box own script + language + attachments — skill line 259. Publish now — skill line 260.
- Video Studio caption styles: 220 animated styles (22 animation families × 10 colour looks from design tokens), card grid with a live preview per card, filters, MCP `studio_list_caption_styles` [live] — skill line 248
- Google Flow (Veo) B-roll in your own Chrome, 0 VentaIQ credits [live; Google may limit]
- Free avatar presenter videos [live]; HeyGen via Connected Apps [needs own HeyGen]
- Video translation / lip sync [needs HeyGen or ElevenLabs]; reference videos and video skills (style), comment-to-edit review loop with versions and QA [live]
- Pro editing in the Video Studio editor: cut transitions (crossfade, dip, push, wipe, zoom, whip pan, blur…), effects per clip / scene / whole video, speed (slow motion), keyframed zoom and punch-ins, PiP box, emoji stickers and shapes; voice enhancement presets (clear, warm, podcast, radio; on by default for recorded voices) [live] (skill lines 249, 250; MCP studio_set_transitions / studio_set_effects / studio_set_clip_motion / studio_set_voice_enhance / studio_add_graphic)
- Own pictures / clips in videos: Claude places each on its line, zooms to the part that matters, cursor click; landscape = screen-recording camera [live]
- Presenter clip made on the server from the video's own narration, lip-synced: real-looking HeyGen presenter [needs HeyGen connected, uses HeyGen credits] or the free Studio cartoon presenter [live; avatar module on]; screens cover parts of the talk, the presenter shows between them (skill line 215, Skills explorer)
- New background for selfie / talking-head videos: green screen (free), AI portrait cut-out with no green screen (credits per second), soft blur (free); blur, colour, brand colour, own picture / clip, Studio backdrops or an AI background; optional AI fine-tune (edges, hair, light) or "let AI do it all"; every option shows its credits first [live; Video Studio module on] (skill line 249, Skills explorer)
- Default video recipe for every organisation (owner 2026-11-20): a project with no skill picked follows the built-in skill "Explainer reel: presenter beside floating panels" (`starter:presenter-explainer`) with that organisation's own logo, colours, products, website and phone; with a new background (cut-out) on a 9:16 video the person stands at 75% on the right and every picture shows in a panel on the left [live; Video Studio module on] — skill line 283
- Video Studio credits you can trust: price on the make button, charged only after the yes; one idempotency key per confirmed run (double click / retry / agent re-send = one run, one charge); a failed, stuck (20 min) or cancelled-while-queued AI edit, clip, render or translation gets its credits back by itself within 5 minutes as its own ledger line; queued videos show "In line: #N" with cancel; real render % ("Making your video: N%"); header meter "This video: ~X cr · Balance Y" with breakdown and expiring packs [live; meter only with enabledModules.studioV2] (skill line 262)
- Step-by-step Video Studio (`/dashboard/social/studio/new`): one question per screen — the way (I speak myself / my video / my AI avatar / ready-made presenter / no face / full AI), topic, product, offer, length, language with a sample line, script, what each line shows (the AI picks, "AI chose: why", Change), who makes the AI clips (VentaIQ / Google Flow / mix / connected app with status and credits), record checks (upright, mic test, language) or avatar / voice, cost check (nothing paid without Yes), AI edit, style, check + approve, post; every problem is an error card (what happened, likely why, 1-click fixes, developer detail) that the AI Employee ("VentaIQ – Your AI Employee", AI badge) reads too; the chat stays one click away [live; Video Studio module on] — skill line 261
- "A video I already have" in the step-by-step Studio: way → upload (no camera, no script first; spoken language picked; frame read from the file) → the AI writes down what was said as the script (the captions; fix any word) → edit level: captions only (kept as it is, lowest cost) / clean edit (fillers and pauses cut, zooms, music, low cost) / full pro edit (adds AI scenes over some lines and sound effects, more credits) with "This video: about X cr" → cost → AI edit → style → check → post [live; Video Studio module on] (MCP studio_listen_video / studio_set_edit_level) — skill line 266
- Video Studio download + watermark: every finished video has Download; every render carries a small "Made by ventaiq.ai" mark bottom-right (the AI-made label stays separately); "Remove watermark · X cr" charges a fixed price after a confirm and renders again without it (refunded if the render fails; price VIDEO_STUDIO_WATERMARK_REMOVE_USD, default $0.50) [live] (MCP studio_remove_watermark) — skill line 267
- Video Studio trust (PRD v2.1): every export with an AI person, AI voice or AI scene gets a burnt-in "AI se bana · VentaIQ" corner label for the whole video + MP4 metadata (generation id, tool) + a provenance row with the file's sha256 (India IT Amendment Rules 2026; no org switch); a photo / 3D avatar or HeyGen twin needs a consent record first (person, purpose, photo / PDF / video / voice note); AI scenes and AI speakers may not show or speak as a real celebrity or politician (blocked before any charge) [live, every org] (MCP studio_record_consent / studio_list_consents) — skill line 262
- Video Studio avatar flow (HeyGen-style): Add an avatar picks Video (best, 30 s–5 min, 1080p+ tips and checks) / Photo / Ready-made / 3D, also right inside the Avatar step; paste the script (language and length read from it); Listen step plays the voice only (word fixes, voice change); lip-sync preview offers a 5 s / 10 s test clip (never the video take) or the full clip [live] (MCP studio_listen_avatar_voice, studio_make_avatar_clip testSeconds) — skill line 268
- Video Studio camera way (I will speak myself): paste script (language, length, shape) → record (Download on every take) → edit level (keep / clean / full) → Style step with face filter (look presets) + brightness and the background card [live] — skill line 269
- Video Studio avatar voice: a HeyGen avatar speaks in its own voice by default (its look's default_voice_id, via the org's own HeyGen speech), switchable to the AI voice in the Listen step [live] (MCP studio_set_avatar_voice) — part of skill line 268
- Video Studio avatar script step, HeyGen way: no language picker (the script's language is detected, any language, and only its name shown); "Avatar in each scene" gives any script line its own presenter (each scene is its own lip-sync clip, joined under one narration; HeyGen scenes each use credits); "No script?" can follow a skill picked or uploaded right there [live] (MCP studio_make_avatar_clip scenes) — skill line 269
- Hinglish captions (Hindi words in Devanagari, English in Roman), brand / pronunciation words for captions and the AI voice (Studio settings, VentaIQ-wide list in Super Admin), "Fix a caption word" on the Check step [live; brand words editor with the studioV2 module] (MCP studio_get_dictionary / studio_update_dictionary / studio_fix_caption_word) — skill line 263
- Caption writing for Hindi / Hinglish videos: Auto (as heard) / Hinglish (Roman letters) / Hindi (Devanagari), same words and timing, applied at render and in the editor preview; "Translate the video" link for other languages (Edit step → Captions panel; project setting captionScript, MCP studio_update_project captionScript) [live; Video Studio module on] — skill line 304
- "Send on WhatsApp / Status" on the Post step: 9:16 MP4 under 16 MB (re-encoded once when needed), phone share sheet, wa.me link fallback [live] (MCP studio_whatsapp_file) — skill line 264
- Avatars "Mine" filter and "Take it in my name" (owner / admin; consent goes with it) [studioV2 module, off by default] (MCP studio_transfer_avatar); HeyGen on VentaIQ's own account for workspaces without HeyGen, charged in credits [off by default; Super Admin → AI platform]
- AI model per Video Studio job (script writing, scene planning, word timings, AI images, narration voice): Automatic by default, or pick a model; each option shows about how many credits a typical job costs (per script / video / minute / image). A retired model (Google 404 "no longer available") falls back to the next live model by itself, for every Gemini call [live; Studio → Settings → AI models; MCP studio_list_ai_models / studio_update_settings models] — skill line 255

## G. Operations (FMS)
- Form builder, master lists, lookups, form dashboards, CSV, history and restore [live]
- Describe a process in words → AI builds forms and chain; ready setups (Order to Dispatch) [live]
- Tasks work view [live]: chains as pills and the picked chain's steps as a pipeline (items per step, late, most stuck); one-line task list in groups (step / person / how late / chain) with sort and item search; default grouping per org, chain or member; bulk give of tasks with no one; "View as member" for owners (a step finished there stays the member's task and score, the record says who did it) (`frontend/src/components/task-engine/WorkView.tsx`, `backend/src/modules/tasks/work-view.util.ts`, skill lines 229–231). App: chain-first filters on the FMS tab only.
- Custom action buttons; production board, planning calendar, block journey, stock, POs, reorder [live]
- Split an item into pieces (-A, -B…) on a chain step; anyone searching for a piece not cut yet can send the whole item to the split step from search (app + MCP `request_block_split`) [live] (`task-engine/utils/split-request.util.ts`, skill line 236)
- Group form bot: "Show the saved answers" card after each save (reply to correct), same-entry questions (a picked Block No fills / corrects the earlier entry instead of a duplicate), and each question's help text guides the AI; card and same-entry are off until the owner sets them per group (web group AI actions, MCP `update_group_actions` showAnswers / sameEntryKeys) [live] (`block-bot/group-action-flow.util.ts` answersCard, `group-entry-merge.util.ts` sameEntryKeyOf, skill lines 290–292). With the card on, a repeat post that differs is held: the bot shows the saved entry and the differences, ✅ changes them; an edited WhatsApp post corrects its saved entry at once (`extract-group-bot-messages.util.ts` editedContent)
- Work out when left empty: a number question can carry a formula used on save only when it is empty (square feet = length x height x pieces / 144); typed values stay; the group bot leaves it empty (web form builder, MCP field emptyFormula) [live] (`operations.service.ts` validatePayload, skill line 293)
- Chain start rule: a chain can start items only from start-form entries filled inside chosen forms (Block Arrival); blocks added from a stock or slab form stay records, not tasks; off until the owner picks the forms (web chain editor → Records, MCP `update_chain` startFromFormIds) [live] (`task-engine/task-engine.service.ts` mayStartFrom, skill line 289)
- Pick-up steps: a step's people take a waiting item from the steps the owner chooses (Dressing from Gantry); off until the owner turns it on per step (web chain editor, MCP `update_process_step` pickUp; app + web + MCP `pick_up_block`) [live] (`task-engine/utils/pick-up.util.ts`, skill line 256)
- Step data from the journey: fill a step's missing form or fix a filled one, change history "who · old → new"; who may is the chain setting stepData (web + app + MCP `fill_block_step`, `edit_block_step_slip`, `get_slip_changes`) [live] (`task-engine/task-engine-step-data.service.ts`, skill line 257)
- Slip printing: a worker prints their task's slip from the Android app on a Bluetooth (Classic or BLE, found by an in-app search and paired there) or Wi-Fi (port 9100) ESC/POS receipt printer (58 / 80 mm), or on any printer the phone can reach through Android's print window, and prints any old slip again from History; drawn as a picture so Hindi and a QR to the item print; owner sets header / footer line, QR, every answer or only card answers (History → Settings, MCP `update_task_engine_settings` slipPrint); on by default, Android only (MCP `get_slip_print`) [live] (`task-engine/utils/slip-print.util.ts`, `mobile/lib/features/printing/`, skill line 282)
- Costing [off by default]; advanced form flows [off by default]
- Offline forms on the phone; paper slip photo → form [live]
- Rename a form question and move every saved entry onto the new key in one go [live, MCP]
- Clear the earlier answers a form keeps for its entries, leaving only today's [live, MCP]

## H. Team, tasks and calls
- One task screen, delegations, checklists, help slips, weekly scoreboard with signed target [live]
- Work targets, team performance, agent reports, lead-assignment report [live]
- Team app (/dashboard/team): People tab (one row per agent: calls, tasks, messages, leads contacted vs target bars, first response, SLA, overdue, phone setup + issues filter; row opens the agent page with checks, targets, heatmap, log) and Calls tab (totals + one call list with phone and WhatsApp group recordings, source column, transcripts); replaces Agent Reports, Agent Health, Calls, Call Report [live] — skill line 235
- Android call log + recording sync matched to leads, transcripts, summaries, dialled-vs-saved check, phone health, shared phones [live]
- Member pages and templates, calendar, multi-business portfolio [live]
- App usage: which screens each member opens, how long, classic vs Desktop mode, per role / member / day; route names and seconds only, no screen content (`screen-views`, MCP `get_app_usage`) [live, owner/admin; /dashboard/app-usage] — skill line 235 (landing copy leaves out Desktop mode, still beta)
- VentaIQ access log: every change the VentaIQ team (Super Admin) made inside the org — web while viewing it, MCP through Super Admin reach, platform template pushes; route / tool and time only (`platform_access_log`, MCP `get_platform_access_log`) [live, owner/admin; Settings → VentaIQ access, /dashboard/settings/platform-access] — skill line 241. Platform Control itself (templates, pushes, Super Admin desktop) is internal: not on the landing page.
- Morning EM: mandatory start of the day in the mobile app for the members it is set for (the app stays behind it, also without internet; owner / admin can let a member in for a day): one question at a time — today's plan (calls, tasks, visits; a low calls plan gets warnings, then is flagged), yesterday's calls with a "why" question each, the owner's own questions, up to three mistakes found by AI in yesterday's call recordings, practice questions (the owner's own first), a score out of 100; every answer saved. Every rule is a setting, for everyone or for one member: minimums, number of warnings, office hours, which parts run, questions, practice questions, the call rules the AI judges by, score weights. WhatsApp group action "Morning EM meeting": the daily report is posted there at a set time, and people write there to see the report / one member's EM or (owner / admin) change the setup (`morning-em`, MCP `get_morning_em_settings` / `update_morning_em_settings` / `list_morning_em` / `skip_morning_em` / `get_my_morning_em`) [off by default: switch on with MCP `update_morning_em_settings`; no web setup page yet] — not on the landing page yet: owner OK on section and wording pending (proposed skill line, job manager: "Morning EM: plan, yesterday's report and call mistakes before work starts").
- AI agent lead counts by source: "leads kahan se kitni aayi" → new leads created in a period (today / yesterday / this week / this month / custom) per source with %, Meta ads total (MCP `get_lead_source_breakdown`, a core tool of the AI agent) [live, every member; an agent sees own leads] — skill line 242. The super admin "Agent refusals" log (System Console → Agent refusals, MCP `list_agent_refusals` / `update_agent_refusal_status`) is internal: not on the landing page.

## I. AI Agent and AI Employees
- AI Agent per member: Morning Edition, lead-by-lead with "why now", pre-call card, WhatsApp drafts, Power Hour, "Ask the boss", live companion [off by default, per member]
- Owner instructions (text + voice) as missions; Agent Watch escalation [same switch]
- Autopilot: drafts the day's replies, follow-ups and calls for one approval [same switch]
- One AI memory with dated facts, search, forget [live]
- AI Employees v2: hire for one duty, powers, rupee budget, approvals, wake events, diary, 7-day probation, stop-all [off by default]
- Ready AI employee roles on existing tools (2026-11-18, `ai-employees/engine/skill-roles.ts`): Payment Collector (dues on accepted proformas by age, reminder with a `upi://pay` link when a UPI ID is on a seller bank account in Settings → Proforma; sends and payment entries wait for approval unless granted), Lead Intake Desk (IndiaMART / BuyLead / Meta form pull, assign, first reply), Purchase & Stock Desk (low stock, reorder, supplier quotes, draft POs for approval), Reputation Desk (comment replies, review requests, testimonials) [same switch as AI Employees v2] — skill lines 248–251
- GSTIN check offline (format, check digit, state, PAN; MCP `check_gstin`, not a GST portal lookup) [live] — skill line 252
- AI Employees v2 "Vendor data" tool pack: an employee fixes vendor city, kind, company, photo-to-product links, product categories, AI re-profile and lead tags; never messages, deletes or merges [off by default, with AI Employees v2]
- Send guard [off by default]; weekly AI tune-up, mistake groups, rule reviews, spend cap, monitoring [live]

## J. Sourcing, vendors, lead buying
- Vendor library with AI checks, merge, photo search, catalogues from PDF/web [live]
- Vendor catalogue requests on WhatsApp; publish vendor products with a margin [live]
- Vendor products page: every vendor's products in one list (search, no-rate / in-catalog filters, add to catalogue with a margin), web + Android + MCP [live]
- Missing-rate ask: the AI messages a vendor privately on WhatsApp for products saved without a rate (9:00-20:00, max 3 times, 3 days apart; switch in Vendor settings, on by default; only products saved from 13 Nov 2026) [live]
- Enquiries with supplier matching [live]; AI enquiry drafts [off by default]
- IndiaMART API pull; BuyLead autopilot (Watch / Approve-first / Automatic) with ROI and rule coach [live; needs the extension]
- Trading desk (back-to-back trading; the org is the principal, buys from the vendor and sells to the customer in its own name): customer asks for a product not in stock → vendors ranked, RFQs in waves (warm vendors free-form from a sales number, cold vendors only an approved template from the official number, STOP = opted out), vendor quote comparison (rate, stock, size, freight, landed, grade, photo match, unusual-rate flags), customer quote with the category margin (min / target per unit and %, round-up), Q&A relay (Stone Gyaan first, identity removed), negotiation engine in code (floor, target, max rounds, MESO packages; the AI only words the reply), privacy filter on every outgoing message (phones, emails, GSTIN, the other side's name), close (vendor reconfirm, PI, Razorpay payment link from the org's own keys, advance only from the signed webhook, auto PO), QC photos + checklist, transport / LR / tracking / delivery, complaints; autonomy Shadow / Assisted / Auto, per step; approvals on WhatsApp (OK / NO / counter); Today screen with today's margin [off by default; owner / admin switch it on in Settings → Trading] (backend `modules/trading`, `CONTRACT.md`; web /dashboard/trading, /dashboard/trading/deals, /dashboard/settings/trading; MCP tools listed in CONTRACT.md) — skill lines 243–247, Superpowers card "Run a trading business without product knowledge" (wide, after the Video Studio card), feature page `/features/trading-desk`. "How it works" slots (feature keys): trading-today, trading-deal, trading-settings, trading-negotiation, trading-relay, trading-close, trading-qc (the public feature page lists them through GET /api/guide-videos/public).

## K. Website, blog, pitches
- AI website, blog with planner/SEO/health, city pages with real price and buyer counts [live]
- Blog cross-post to WordPress, Shopify, Blogger, Ghost, Webflow [live]
- Website / competitor check with one-click SEO fixes [live]; WhatsApp widget for any site [live]
- Search Console, redirects, import, own domain [live]; digital pitches [off by default]; a pitch page made from the client's website link (reads home / about / services / contact, the AI writes a draft from what the site says, AI credits; `pitches/pitch-website.service.ts`, MCP `create_pitch_from_website`; skill line 258)
- Found in AI answers (G12) [live]: robots.txt lets AI search crawlers in (AI training is the owner's choice), an llms.txt guide on every site, an "AI answers" score for blog posts, visits and enquiries from ChatGPT / Perplexity / Gemini / Copilot / Claude counted, and a weekly check (Gemini with Google Search, up to 20 questions, every plan, from the marketing AI budget) of whether AI answers name the business, in which place, whether its site is cited and who is named instead (`sites/ai-visibility.service.ts`, Website → AI answers; skill lines 220–223). ChatGPT / Claude / Perplexity as checked engines: not yet. Also (G12.5, skill 226): the website check reads the business's own site per AI crawler (robots.txt, firewall, llms.txt, structured data) with platform steps and a ready llms.txt — steps to copy, nothing changed on their site. (G12.6, skill 227): a listings checklist (Google Business Profile, Bing Places, Apple, JustDial, IndiaMART, TradeIndia, Sulekha, Facebook, Instagram, YouTube, LinkedIn + sites AI cited) with the name / phone / city checked on each profile link; it never signs up or posts.
- Website forms with routing (source, tags, stage, agent or routing rules, WhatsApp auto-reply), CTA blocks (call / WhatsApp / form / download), AI landing pages with UTM capture, up to 10 extra domains per site [live] (`/features/website-forms-landing-pages`)

## K2. Email marketing and sending domains
- Email campaigns: audiences (filter / segment / tag / CSV), block templates with merge fields, AI draft from a goal, test send, schedule, throttled send, pause / resume, one-click unsubscribe, open / click / reply reports, email steps in follow-up campaigns [built; sending needs the platform SES setup on prod] (`/features/email-marketing`)
- Several send domains and addresses per org, DNS records with DKIM / SPF / DMARC status, bounce and complaint block list [built; SES setup on prod] (`/features/email-from-your-domain`)

## K3. VentaIQ on the tenant's own domain
- app.theirbusiness.com with their name, logo, colour on login and app; invite / login / notification links use it [built] (`/features/your-own-domain`)

## L. Connect
- MCP connector, ~400 tools, ChatGPT/Claude over OAuth, prompts on every page [live]
- Browser AI (WebMCP), Connected Apps [live]
- Chrome extension "VentaIQ Capture": side panel, capture StoneContact / IndiaMART / any taught site, list pages as data sets with scheduled runs, phone lookup, BuyLeads, comment queue, LinkedIn, Google Flow [live]; browser hands [off by default]
- Setup helpers; agent-led onboarding [live]
- "How it works" tutorial videos per page (web) and app screen, in the reader's language (falls back to English), managed by Super Admin or over MCP (`guide-videos`, `list_guide_videos` / `add_guide_video`) [built, no videos yet: not on the landing page until the first videos are published; ask the owner for the wording then]
- Sign-up "Your Business" form: a new owner first fills name, company, website, logo, what the business does, customers and biggest problem; the AI starts from it (business profile) and the VentaIQ team sees it on the sign-up lead to prepare the demo; industry-wise questions in 12 languages, "Finish later" after name / business / type (the rest become a checklist item Veda asks), optional first products, then a sample WhatsApp reply from their answers and a Connect WhatsApp button; the answers fill Veda's setup flow so nothing is asked twice [live; follow-up PR] — skill lines 235, 279
- App: Android live; iPhone in TestFlight, not on the App Store yet. App screens in English, Hinglish, Hindi.

## L2. Widget Studio
- Widget Studio (/dashboard/widget-studio, also a Desktop app): describe a widget in plain words and
  the AI writes it (small sandboxed HTML card, sizes small / medium / large / xlarge, icon, colour,
  data tools); live preview at every size, edit code, regenerate, version history + restore, draft /
  published, for roles / people; "make widgets from this dashboard" splits a custom dashboard into
  widgets; place on my desktop, a desk, or inside a dashboard (block). Same bridge as dashboards
  (vq.call / vq.subscribe). MCP list / get / create / update / delete / restore custom widgets,
  generate_custom_widget, generate_widgets_from_dashboard, place_custom_widget [live, owner / admin /
  workflow managers make them; uses AI credits] — skill line 237 (web page; Desktop mode itself still
  not on the landing page)

## M. Billing
- Razorpay plans, AI credits + top-ups, limits, BYOK [live]
- Two price lists (2026-11-24): India in rupees + 18% GST (Starter ₹2,999 / 3,000 credits); every other country in US dollars with no GST added (Starter $100 / 10,000 credits, Growth $229 / 23,000, Business $499 / 50,000; packs at 1 credit = 1 US cent). #pricing shows the rupee list in India and the dollar list abroad (other currencies are an estimate of the dollar price, "you pay in US dollars"); the hero price line follows the same guess [live]
- No refunds, any country: cancel any time and the plan runs to the end of the paid period. The landing, pricing note, trial screen and policy pages say "Cancel any time"; never write "money-back" again. Only wrong charges go back by themselves (double charge, charge after a cancel, unused days on an upgrade) [live]

- Live, two-way custom dashboards: edit in place, quick add, inline status, Saved · Undo toast, VentaIQ "Allow?" box for deletes, live refresh on any change (socket `record:changed`, SDK v2 in docs/dashboards/bridge-sdk.md) [live, web; Android app keeps its 1-minute refresh] — skill line 237
- Custom dashboards list: search (name, description, group), filters (built with, who sees it, in app, pinned), sort, card / list view; owner / admin file dashboards into their own groups (sections on the page, titles in the sidebar; rename / remove a group; other members see a plain list) (`custom_dashboards.group_name`, MCP `list_custom_dashboards` search / group, `update_custom_dashboard` group) [live, web] — skill line 294

## M2. Desktop mode (beta, off by default: My Preferences → Desktop mode)
- Dashboard desks: a named set of custom dashboards (shown live) + desktop widgets for one job;
  presets Owner / Factory / Calling (Factory and Calling matched to dashboards by name); shown by
  role or given to a member (kept in the member config, every browser); members swipe to them like
  the AI employees' desktops; "show me factory desk" switches; owner/admin edit in "Edit desks";
  MCP `list_dashboard_desks` / `save_dashboard_desk` / `assign_dashboard_desk` /
  `delete_dashboard_desk` [off by default with Desktop mode]. Not on the landing page: Desktop
  mode itself is not there yet; ask the owner before adding it (skill line + section).
- Desktop preferences in the account (every device): switch, dock (pins, position, size,
  auto-hide), look (wallpaper, appearance, accent), spacing, text size, animations, Launchpad apps
  and order, tray items, widget layout per screen size, shortcuts, notification cards, desk order;
  team default by owner/admin (new members or everyone); Customize desktop panel; MCP
  `get_desktop_prefs` / `update_desktop_prefs` / `reset_desktop_prefs` /
  `get_desktop_team_default` / `set_desktop_team_default` / `control_desktop` [beta with
  Desktop mode]. Docs: docs/desktop-os/agent-desktop-actions.md.
- Desktop tour: role-aware, skippable, resumable on any device, re-open from the tray menu [beta].
- Agent Desktop plans: several commands in one ask ("pin tasks, dark mode, open the factory
  desk"), a progress line, Stop and one-click Undo; unknown parts go to the agent's tools [beta].
  Proposed skill line (needs the owner's OK, Desktop mode is not on the landing yet): "Set up your
  desktop once and it follows you to every device; tell the AI 'pin tasks, dark mode, open the
  factory desk' and watch it happen, with one-click undo."
- The agent's character "Veda" (one platform name + character, super admin only: System Console →
  AI agent identity; MCP get/update_agent_identity): a small robot character (moods from real
  state; it docks as a mini robot when the desktop scrolls, never off screen), presence line, welcome-back summary, one polite nudge (Stay quiet), greeting with today's
  numbers, data chips, push-to-talk + spoken replies, live action cards with undo [beta with Desktop
  mode]. Proposed skill line (owner OK needed): "Meet Veda: she greets you with today's numbers,
  tells you what she did while you were out, and every action comes with an undo."
- AI employees' faces and personalities (avatar JSON; employee form → Character; MCP
  create/update_ai_employee face + personality): their own robot from the same family (colour, eyes, accessory, antenna) in the dock, desktop and chat,
  reacting to wins and problems; personality in team chats only unless switched on for customers
  [live with AI employees]. Proposed skill line (owner OK needed): "Each AI employee has its own face
  and way of talking with your team, while customers always get your business's tone."

## N. Verticals
- Colony (housing society) workspace [experimental]; Vastu Map [experimental]. Owner 2026-11-12:
  experimental features stay off the landing page; ask the owner before adding one.

## Audit 2026-11-12 (checked in code, added to the landing)
- Leads: CSV / pasted-list import with a duplicate dry run (no .xlsx) [live]; own lead fields and
  stages [live]; stage progression rules (first reply, intent, keyword, PI sent/accepted/rejected,
  won/lost) [live, seed button adds starters]; customer types with review queue [live]
- Proforma: buyer link (viewed, typed-name accept → note, stage, chain, CAPI) [live]; templates
  (domestic GST, export, quote, packing list) [live]; approval before numbering [live]; payment
  tracking (advance/balance, mode) [live]; PI report by agent and firm [live]
- Plain-words lead search + saved filters [live]; testimonials/case studies used by the AI on trust
  questions [live]; practice chat (playground) [live]; closed-deal reopen guard [live]; AI stop
  labels [live]
- Follow-ups: nurture playbooks [live]; rule test run (count + 5 examples, changes nothing) [live];
  broadcast delivery report [live]
- Ops: master lists + lookups [live]; form dashboards, CSV export, history, restore [live];
  planning calendar [live, per chain step]; Chain Health (on demand, replays missed slips) [live];
  missing-answer tasks for forms [off until a rule], routed by the step's block rules (category →
  worker) and per question to who sees it; owner/MCP-filled slips go to the step's worker [off until a rule]
- Form data health: old-version entries, number text, missing units, removed answers, numbers 20× off
  (wrong unit) on the form page; one Fix; form save sends you there when old entries remain [live]
- Team: escalation pool by load + daily task cap [off until set]; phone health gate [live];
  AI calendar (/dashboard/calendar, docs/calendar/spec.md): follow-ups, visits, tasks, delegations, own reminders, plan
  entries, AI employee wake-ups + duties, Veda schedules, status posts, email campaigns, social posts; day / week / month /
  agenda, people + type filters, drag to move, overload (daily task cap) + clashing-visit warnings, day summary, Ask Veda
  (plan my day / free slot / tomorrow); MCP list_calendar_events, get_calendar_day, find_free_slot, reschedule_calendar_item
  [live; overload warning only when a daily cap is set] — skill lines 184, 248, 249; personal reminders (app/MCP) [live]; Kaam do / weekly review [live]
- Owner alert: Agent Watch, every 5 min 9:00–21:00, critical after 60 min, member warned, 15 min
  later lead/manager/owner get a push (once a day per member) [live]
- AI control: spend limits set and shown in credits (kept as set when the rate changes; checked in
  USD inside), daily/monthly/per service + spike alert [off until set]; AI
  monitoring page [live]; rule replay / segment replay [live]
- Sourcing: vendor catalogue requests [live]; enquiry supplier matching [partial: AI drafting needs
  `productEnquiries`]; ad playbooks + morning ad check [live]; post approval + first comment [live]
- Browser AI (WebMCP), browser hands, extension phone lookup: not experimental (owner 2026-11-12),
  off by default and switched on on request; on the page with "(on request)". Send guard outside
  AI employees is not on the page. Customer-bot price guards only log by default, so the
  page must not say the AI "never" quotes a wrong price.
- Off by default and marked so on the page: late takeover, missed-task fallback, not-on-WhatsApp
  tag, digital pitches, AI Employees v2 (probation, diary, stop-all), export pricing.

## Hero capabilities (landing "Superpowers")
WhatsApp groups that do the work · AI agent per person (Morning Edition, Autopilot, Ask the boss) ·
AI employees with probation, budget and diary · nothing slips through (owner alert, load sharing,
Chain Health) · shaped to your business (fields, stages, auto stage, types, import) · proforma to
payment · run it from ChatGPT/Claude (MCP) · Chrome extension ·
photo → product with self-measured accuracy · describe a process, get the FMS · ads judged on sales ·
website kit · Trading desk (sell what you do not stock; off by default; wide card after the Video Studio, links to `/features/trading-desk`) · Video Studio (one-box plan, skills and references, on camera / AI voice / avatar, own pictures, comment-to-edit; card placed 4th, links to `/features/ai-video-studio`).
New in VentaIQ (#new, `Launches.tsx`): email marketing · email from your own domains · VentaIQ on your own domain · website forms and landing pages.

## Do not claim
- A money-back guarantee or refunds on request (removed 2026-11-24: plans are not refundable).
- Birthday / festival greetings (the code ignores such forwards).
- Attendance (no such feature).
- iPhone app on the App Store (TestFlight only).
- Languages beyond English / Hinglish / Hindi in the app screens.
