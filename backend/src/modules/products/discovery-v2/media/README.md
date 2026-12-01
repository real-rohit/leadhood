# Discovery engine v2: photo, voice note and video (package D4)

What a customer sends besides words, read for product search. Spec: `docs/ai/product-discovery-engine-v2-2026-11.md`
sections 3, 4, 5.5, 6. Nothing here names an industry: photo kinds are a fixed generic set, their
words and the attributes come from configuration (a `natural_stone` preset exists).

## Flow of one customer photo

1. **Kind first** (`photo-kind.classifiers.ts`, `PhotoKindClassifier`): close-up / in use / screenshot /
   not a product. Gemini Decisions API (`gemini-decision-1`) or the photo-reading model; the other one
   is the fallback. A confident `not_product` (≥ `notProductMinConfidence`) stops here: **no product
   search runs**. The kind check, the photo vector and the reading start together; the search waits for
   the kind.
2. **Read the photo** (`readPhoto`): one vision call gives the product box and the attributes, with the
   truth-card attribute lists (D1 `buildVisionSchema` / `parseVisionReading`, same allowed values).
   Result: the requirement fragment (`MediaAttr[]` with confidence).
3. **Crop**: when the box arrives within 600 ms after the kind, the crop vector joins the search.
4. **Image search** (`searchPhotoVectors`): every photo vector of a lot counts (`image`, `image:N`,
   labelled customer photos `label:*`, product-video frames `vframe:*`); a lot scores by its closest one.
5. **Must-haves stated in words** (`requirement-merge.util.ts`): lots that break a stated colour /
   type / budget are left out (`excludedByStated`). The photo fragment only fills keys the customer
   did not state (`mergeMediaFragment`).
6. **Verdict** (`verdicts` + `media-verdict.util.ts`): one call over the customer photo and up to
   `photosPerCandidate` photos of each of the top `verdictCandidates` lots (Decisions API choice with
   probabilities, or the vision model with a named difference). Rules: a confident filter-attribute
   conflict caps at `similar`; a weak answer steps down a level; no model answer = at most `similar`;
   `similar` always names a difference.
7. **Wording** (`buildWording`): "we have this" only for `same` (agreed with D3: "very similar" led to
   wrong substitutions on not-stocked photos); very similar / similar lots are offered with the
   difference named; nothing = say so.

Voice notes: transcript (or speech-to-text) → `correctTranscript` with catalog names and D2's
approved aliases / not-stocked names (D2's deterministic matcher) → `correctedText` for the text path.
Optional second signal: the voice note itself embedded (MP3 via ffmpeg) against text vectors.

Customer videos: one video-model call names the moments that show the product (fallback: frames
spread evenly + kind check per frame), ffmpeg cuts those frames, the photo path runs on the best
`customerVideoFrames`, candidates merged per lot.

Product videos (`product-video-index.service.ts`): owner / admin run, estimate + dry run, budget
(≤ 15 USD), resumable (`discovery_media_jobs.pending`), frames stored as `vframe:<video>:<n>`
vectors (optional direct video vector `video:<n>`), model + format recorded on every vector. Today's
photo search reads only `image*` / `label:*`, so these vectors change nothing until this path is on.

## Switches

- Customer messages: only while engine v2 is on (`contracts.ts` `isDiscoveryV2On`, today
  `settings.discoveryV2.enabled`, through D3's `resolveDiscoveryV2Settings`) **and** `settings.discoveryMedia.enabled`.
  Otherwise `analyzeMessageMedia` returns `used: false` without any call (old path unchanged).
- The test box (`POST /products/discovery-media/test`, MCP `test_media_product_search`) runs while off.
- Every setting is on the web: AI Orchestration → Product discovery → "Photo, voice note and video".

## Files

| File | What |
|---|---|
| `contracts.ts` | Types shared with D3 (`MediaAnalysis`, verdicts, fragment, `PhotoKindClassifier`), the v2 switch |
| `discovery-media.service.ts` | Photo / voice / video paths, settings |
| `media-verdict.util.ts`, `requirement-merge.util.ts`, `transcript-correction.util.ts` | Pure rules |
| `media-gemini.util.ts` | Decisions API and multi-part embedContent (several images, audio, video) |
| `media-ffmpeg.util.ts` | Duration, frames, clip, MP3 |
| `product-video-index.service.ts`, `discovery-media-jobs.repository.ts` | Product-video runs (RLS, migration 0463) |
| `discovery-media.controller.ts` | REST `/products/discovery-media/*` |
| `discovery-media.eval-engine.ts` | Engine `d4-media` for the discovery test set (D6) |
| `cli/run-media-eval.ts` | Local measurements (kinds, photos, voice, speed) |
| MCP | `mcp/mcp-discovery-media.tools.ts` / `.executor.ts` (7 tools) |

## Checks

`npx jest src/modules/products/discovery-v2/media` (the DB spec needs `DMEDIA_TEST_DATABASE_URL` = the
local DB with migration 0463, and ffmpeg). Image-model comparison: `scripts/ai-eval/discovery-media/`,
results in `docs/ai/discovery-image-model-comparison.md`.
