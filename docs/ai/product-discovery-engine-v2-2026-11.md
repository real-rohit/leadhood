# Product discovery engine v2: why the AI suggests the wrong product and what to build

Date: 2026-11-24. Status: research and plan. Part of chat brain v3 (packages D0 to D6 in the implementation plan).
Basis: the live search code (read on current `master`), Stone eXpert prod data, and current research.

## 1. Short answer

The owner's suspicion is right: what the vectors "know" about a product is thin and generic, and partly out of date. But a newer vector model alone will not fix it. Three things cause wrong suggestions today:

1. **The product record is poor.** The text that gets embedded is a trade name plus one AI-written marketing paragraph that sounds the same for every stone.
2. **The engine is built to always return something.** When it does not have what was asked, it returns "closest" items instead of saying so.
3. **A customer photo overrides what the customer said**, and "similar looking" is accepted as a match.

The fix is a discovery engine built on **true, structured product facts**, **hard filters before any similarity**, **an honest "we do not have that"**, and **one simple way for the owner and staff to teach it**. For a catalog of this size (345 live lots), the newest idea in the field fits well: let the model read the whole catalog instead of guessing through vector similarity.

## 2. What is measured (Stone eXpert, prod)

Search logs cover 11 to 24 Nov 2026 (logs are kept 30 days; 859 searches).

| Finding | Number |
|---|---|
| Live lots | 345 (194 Italian marble, 86 Alaska granite, 33 normal granite, 20 Indian marble, 12 granite marble); 180 varieties |
| Text vector older than the product's last update | 299 of 345 |
| Vectors that belong to deleted or inactive products | 193 |
| Vectors with no model recorded | 2,103 of 2,131 |
| Product description | Typically one line: "Color: White / Thickness: 18 mm / Total Slabs: 86" |
| Variety profile (the main embedded text) | Written by a small model from one photo; about 238 characters; nearly all say "elegant flooring, wall cladding, bathroom vanity" |
| Colour field | Blank on 72 lots (21%); only 13 coarse values (White, Beige, Grey...); case duplicates |
| No price | 80 lots |
| Text searches answered with "closest" / relaxed / nearest instead of a real match | 94 of about 565 (17%) |
| Items handed to the reply model per search | 13 to 15 on average |
| Photo searches | 282: 132 "match", 130 "not a product photo", 20 no match; about 8 seconds each |
| Training labels ever saved (all businesses) | **0** |
| Asked-for names not in the catalog | 236 logged: Makrana (10), Katni (9), Kota (6), Tiles (6), Makrana White, Calacatta, Botticino, Thassos... |

Real "closest" answers from the log:

| Customer asked | Engine returned |
|---|---|
| Kota (a blue-grey limestone the business does not stock) | 20 items, led by a black granite and a beige Italian marble |
| tiles | 20 Italian marbles |
| Labradorite | Alaska Quartz, Lava Gold |
| Jet Black | Markino black, Rajasthan black |

## 3. Why, in the code

Paths under `backend/src/`.

| Cause | Where |
|---|---|
| Embedded text = name, category text, colour, AI profile, tags, description. Thickness, finish, size, stock are not in it | `products/product-profile.util.ts` `buildProductSearchText` |
| Profile written once per variety from the first photo of one lot | `products/product-embedding.service.ts` `describeProductPhoto` |
| Catalog sync rewrites name, description, metadata but re-embeds only when images change; colour edits never re-embed | `products/catalog-sync.service.ts`, `products.service.ts` |
| Unknown name → returns the category's items as "closest" (default `noMatchAction: closest_labelled`) | `products/discovery/discovery-rank.util.ts` |
| Low relevance floor (meaning 0.22, keyword 0.3) | same |
| Words like "light", "dark", "mm", "finish", "thickness" are thrown away as filler | `discovery-intent.util.ts` |
| Colour: only catalog colours + 14 basics; ignored when a variety name matches | same |
| A photo match **replaces** the text results; price and colour are not applied | `discovery/product-discovery.service.ts` |
| Any customer photo from the last 30 minutes counts as "current" and is re-used every turn | `ai/services/ai-agent.service.ts` |
| Photo check accepts "similar (visibly different)" (score 6, minimum 5) and compares only each candidate's first photo | `product-discovery.service.ts`, `ai-core.service.ts` |
| The reply model gets name, description, price, look, tags; not colour, thickness, finish or stock | `search-products.handler.ts` |
| If the reply names none of the found products, photos of the first hit are attached anyway | `ai-agent.service.ts`, `product-share.util.ts` |
| Voice: only the transcript as chat text. Video: never searched. Product videos: never indexed (225 lots have one) | `customer-inbound-media.util.ts` |
| Labels teach almost nothing: only a photo label adds one vector; text corrections change no ranking | `product-discovery-labels.service.ts` |
| No stone knowledge in discovery (`material_knowledge` is used only by trading) | `schema/trading.ts` |

## 4. What is new in the field, and what it is worth here

Accessed 2026-11-24. I searched for community threads on Reddit and Hacker News; the searches returned mostly engineering blogs and papers, not forum threads, so the "community" view below comes from those.

| Idea | What it is | Verdict for this catalog |
|---|---|---|
| Structured filters + embeddings, with the model turning the request into constraints | 2026 e-commerce work pairs tuned embeddings with structured filters and has the model write the constraints (arXiv 2601.16492). A support-AI vendor reports flat vector search cannot enforce "under ₹X" and moved to structured search (Fin AI research) | **Core of v2** |
| Model does intent and questions; retrieval, rerank and variety are plain functions | RecSys 2026 system over live catalogs (arXiv 2608.27006) | **Adopt** |
| Agentic search: the model reads and filters data with tools instead of trusting similarity | Several 2026 guides: keep vector search as one tool, let the model drive | **Adopt.** With 345 lots, a compact catalog index (about 20,000 tokens, cached) fits in the prompt, so the model can scan every lot |
| Ask or show: clarify only when unsure | ProductAgent (EMNLP 2025); adaptive strategies (ECOM'26) | **Adopt**: one question when two readings differ; never a form |
| Rerank the short list with a strong model that sees everything | Hybrid + rerank is the standard advice; multimodal rerankers exist (Qwen3-VL-Reranker, arXiv 2601.04720) | **Adopt**, using the reply model or Gemini on at most 20 candidates |
| Newer multimodal embedding models | Gemini Embedding 2 (in use), Voyage Multimodal 3.5, Qwen3-VL-Embedding, Jina v4 | **Test, do not assume.** Gains are small until the product text is fixed. Compare on our own labelled photo pairs |
| Late interaction / multi-vector (ColBERT, ColQwen, Jina v4) | Many vectors per item so small details match | **Later**: could help slab texture; costs storage; test on labelled pairs first |
| Material-specific image embeddings | DINOv3-family models tuned for material and texture (MaRI, CVPR 2025; Φeat, arXiv 2511.11270). Off-the-shelf DINO is strong on shape but weak on colour (arXiv 2503.09867) | **Promising for photo → slab**, research-grade. Test as a second image signal next to colour features |
| "Like this but darker" (composed retrieval) | Active 2026 research | **Do it with attributes**: photo → attributes → change one → filter. No special model needed |
| Generative retrieval / semantic IDs | The model generates item IDs; used at very large scale; 2026 papers place it as a supplement | **Not for us**: built for millions of items |
| Approximate vector indexes (HNSW), vector databases | Speed at scale | **Not needed** at 2,000 vectors |
| Fine-tuning an embedding model on our data | Possible once labels exist | **Not now**: zero labels today |

One caution from research: a 2026 study found model-driven persuasion can push users to promoted items far more than a ranked list does (arXiv 2604.04263). So ranking stays honest: pinned or promoted lots are marked as such internally and never beat a better match on must-have requirements.

## 5. Design of discovery engine v2

### 5.1 Product truth card

One structured record per lot, built from the supplier feed plus a strong vision model looking at **all** photos of that lot (not one photo per variety), then confirmable by a person.

| Field | Values (fixed lists) |
|---|---|
| Stone type, family, origin | marble / granite / quartzite / onyx...; Italian, Indian, Alaska... |
| Base colour, tone | white, beige, grey, black, green...; warm / cool; light / mid / dark |
| Vein colour, vein style, pattern size, contrast | gold, grey, black...; linear, cloudy, spider, brecciated, plain, speckled; fine / medium / bold; low / high |
| Finish, thickness, slab size, pieces, sqft in stock | from the feed, kept current |
| Price, offer, price-on-request | from the feed |
| Suited uses | from stone properties plus owner rules (for example polished marble on kitchen counters with a care note) |
| Other names, look-alikes | trade names customers use for it; stones it resembles |
| Photos by kind | full slab, close-up, installed, video frames |
| Standing of each field | from feed / AI-read / person-confirmed |

The AI-read fields carry a confidence and go to a short review queue when low. The marketing paragraph stays for customer-facing text but is no longer what search runs on.

### 5.2 Stone knowledge

A small owner-approved knowledge base, per business:

- **Names we do not stock** (Makrana, Katni, Kota, Thassos, Botticino...): what it is, and one of three answers: "we do not have it"; "we do not have it, the closest look we have is X, here is the difference"; or "we can source it" (vendor side exists).
- **Aliases and spellings**: Hinglish and phonetic variants, learned from the 236 logged misses and from staff chats.
- **Rules of fit**: which stones suit which use, thickness per use.

A substitute is only ever offered with the words "we do not have X" first. It is never shown as if it were the thing asked for.

### 5.3 Understanding the request

The reply brain keeps a running requirement for the conversation (it is part of the buyer-mind state): must-haves (stone type, colour family, budget ceiling, use, thickness) and nice-to-haves (vein style, tone), each marked said / inferred. Text, voice, photo and video all update the same requirement. Words like "light", "dark", "18 mm", "polished" become constraints instead of being dropped.

### 5.4 Finding

1. **Hard filters first** (plain SQL on the truth card): stone type, colour family, budget, stock, thickness. Must-haves are never relaxed silently.
2. **Candidates** from three signals inside the filtered set: names and aliases (with sound-alike matching), meaning search on the truth-card text, and image similarity when a photo is involved.
3. **Rerank** up to 20 candidates with a strong model that sees every attribute and the requirement, and returns for each: fits / fits except X / does not fit.
4. **Catalog in view**: the model also has a compact index of every lot (name, family, colour, pattern, price, stock) in its cached prompt, so it can notice a match the signals missed.
5. **Answer types**, always explicit: exact match; fits with one stated difference; nothing fits (say so, then ask one question or offer an approved substitute).

Relaxing a must-have happens only by asking the customer ("nothing in beige under ₹150; shall I show beige up to ₹200 or other colours under ₹150?").

### 5.5 Photo, voice, video

- **Photo:** first decide what it is: slab close-up, installed floor or wall, a screenshot of someone's catalog, or not a stone (130 of 282 photo searches were "not a product"). Crop to the stone. Read its attributes with a vision model. Search by attributes and by image similarity together. Compare against several photos of each candidate, not only the first.
- **Match wording by evidence:** "we have this" only for same / very similar; "similar look, differs in X" for the rest; never silent.
- **Photo and words together:** the photo is one more piece of the requirement. It never erases budget or colour the customer stated. A photo counts for the message it came with, not for 30 minutes.
- **Voice:** transcript corrected against the catalog and alias list (stone names are what speech-to-text gets wrong), then the same path.
- **Video:** sample frames with a video-capable model, keep the frames that show stone, then the photo path. Product videos are sampled the same way into extra indexed photos.

### 5.6 Teaching it

Today there are zero labels because labelling is a separate screen. v2 makes teaching a side effect of normal work:

| Signal | Where it comes from | What it changes |
|---|---|---|
| "Right" / "Wrong, it is this one" / "We do not have this" / "Not a product" | One tap under any AI product suggestion, in the web inbox and the mobile chat | Alias learned; truth-card field corrected; do-not-stock entry; a hard negative pair; a test case |
| Staff sends a different product right after the AI | Automatic, from the ledger | Proposed correction for a person to confirm |
| Customer says "not this" or asks again | Automatic | Marks the earlier result as a miss |
| Visit, proforma, sale on a shown lot | Outcomes in the ledger | Which lots work for which request |
| Owner teaches directly | "When someone asks Kota, say...", "Statuario means these lots" | Stone knowledge, through the same approval tiers as other learning |

Every accepted correction becomes a permanent test case, so the same mistake cannot return unnoticed.

### 5.7 Measuring

A discovery test set from real logs (text, photo, voice), scored on: right product in the first result and in the first three; wrong-substitution rate (target near zero); correct "we do not have that"; must-have violations (target zero). No change to settings, models or the truth card goes live if these get worse.

## 6. Embedding model question

### 6.1 What Google shipped, and what we are not using

| Item | What it is | For us |
|---|---|---|
| Gemini Embedding 2 | One vector space for text, images, **video (up to 120 s), audio (up to 180 s)** and PDF pages; up to 6 images in one call; sizes 128 to 3072. Now generally available | We already use it, but only for text and single images. We can embed product videos and customer voice notes and videos **directly**, and one vector for several photos of a lot |
| Task prefixes | For this model Google says to format queries and documents with the right task prefix in the text (not the old `task_type` setting) | **A defect in our code.** `fetchGeminiMultimodalEmbeddingWithUsage` puts the *query* prefix (`task: search result \| query: …`) on every text-only input, and no document format exists anywhere. So product texts (and memory facts) are embedded as if they were search queries. Fix in D0, then re-embed and measure |
| EmbeddingGemma 2 (17 Nov 2026) | Small open multimodal embedding model you can host yourself | Not needed; keeps a fallback if cost or privacy ever demands it |
| Vertex ranking API (`semantic-ranker`) | A dedicated model that re-scores candidates against the query | A candidate for the rerank step in D3; compare with using the reply model |
| Gemini Decision 1 (`gemini-decision-1`, Decisions API, beta, Nov 2026) | A model that writes no text. One call answers up to 1,000 yes/no, multiple-choice (up to 255 options) or rubric questions about a shared input, each with probabilities and a confidence. Input can be text, images, audio, video or PDF; 262,144-token context; $0.10 per million input tokens, no output charge; no system prompt, no chat history blocks (official docs: aistudio.google.com/docs/decisions-api) | **Strong fit for the small decisions around the brain**, not for writing replies: photo kind check (today a 5 to 8 s vision call), "does this lot meet every requirement" for rerank with a confidence we can threshold for "we do not have it", draft checks (promised a discount? a delivery date?), customer-type and routing calls, cheap first-pass grading in the test sets. Not yet called from here: this machine has no Gemini key. Probe script: `scripts/ai-eval/probe-gemini-decision.mjs`. Accuracy on Hinglish and on slab photos must be measured on the golden sets before anything depends on it |

Release dates differ between sources for several of these; check Google's own model pages before budgeting.

### 6.2 Decision

Keep Gemini Embedding 2 for now. In package D4, compare it on our own labelled slab pairs with one multi-vector model and one material-tuned image model, and switch only on a measured gain. Record the model on every vector (2,103 have none), so a model change can never silently mix spaces.

## 7. Packages (added to the implementation plan)

| ID | Package | Delivers | After |
|---|---|---|---|
| D0 | Data repair | Rebuild stale vectors, remove vectors of dead products, re-embed on every content change, record model on every vector, fill blank colours and tidy values, report lots without price | none |
| D1 | Truth cards | Attribute lists, vision extraction from all photos, review queue, web editor, MCP tools, mobile card | D0 |
| D2 | Stone knowledge | Do-not-stock names, aliases, substitutes, fit rules; seeded from the 236 misses and staff chats; owner approval | none |
| D3 | Engine v2 | Requirement state, hard filters, candidates, rerank, catalog index in prompt, explicit answer types, no silent relaxing; the brain's search tool returns full attributes | D1, D2, P4 |
| D4 | Photo, voice, video | Photo kind check, crop, attribute reading, multi-photo compare, evidence-based wording, voice correction, video frames, image-model comparison | D1 |
| D5 | Teach search | One-tap feedback in web inbox and mobile chat, automatic signals from the ledger, corrections queue, MCP tools, hints, i18n | D3, P9 |
| D6 | Discovery test set | Scenarios from logs, metrics above, baseline of today's engine, gate in the merge checklist | none |

## 8. Questions for the owner

1. For names you do not stock (Makrana, Katni, Kota, tiles): say "we do not have it" only, or also offer the closest look with the difference stated, or offer to source it?
2. May the AI show price-on-request lots (80 today) when the customer gave a budget?
3. Who confirms AI-read attributes on truth cards: owner, or any staff member?

## 9. Sources

- LLM-based semantic search for conversational e-commerce queries: https://arxiv.org/abs/2601.16492
- Conversational recommendation over live catalogues (RecSys 2026): https://arxiv.org/abs/2608.27006
- Structured, agentic RAG for e-commerce (Fin AI research): https://fin.ai/research/structured-agentic-rag-for-e-commerce
- ProductAgent, clarifying questions: https://arxiv.org/html/2407.00942v1
- Ask or recommend study: https://dare.uva.nl/id/70b80505-4b22-4388-b918-57f94291aebe
- Qwen3-VL-Embedding and Reranker: https://arxiv.org/pdf/2601.04720
- MaRI material retrieval (CVPR 2025): https://arxiv.org/html/2503.08111v1
- Φeat, material-aware features: https://web3.arxiv.org/pdf/2511.11270
- DINO colour weakness in object retrieval: https://arxiv.org/pdf/2503.09867.pdf
- Composed image retrieval (TEMA): https://arxiv.org/pdf/2604.21806
- Generative retrieval as a supplement in e-commerce search: https://arxiv.org/html/2605.14434
- Hybrid search guides: https://blog.supermemory.ai/hybrid-search-guide/ , https://infiniflow.org/blog/best-hybrid-search-solution
- Agentic search vs RAG: https://www.datacamp.com/blog/what-is-agentic-search
- Commercial persuasion in AI-mediated conversations: https://arxiv.org/html/2604.04263
- Gemini video understanding: https://ai.google.dev/gemini-api/docs/video-understanding
