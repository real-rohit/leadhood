# Image model comparison for photo search (package D4)

Date: 2026-11-24. Catalog: local copy of Stone eXpert (342 active lots with photos, 944 photos, first 3
per lot). Customer photos: the photo cases of the discovery test set (D6, set d1) whose answer is a
known lot, read from prod storage read-only into a scratch folder (never in git or a database).
Scripts: `scripts/ai-eval/discovery-media/` (01 export, 02 Gemini vectors, 02b stored vectors, 03 DINOv2, 04 scores).

## Short answer

- **Keep `gemini-embedding-2`, one vector per photo, and score a lot by its closest photo.** It beats the
  open model tried locally (DINOv2-base, Meta, open weights, ran on this Mac's GPU) on every measure,
  on catalog pairs and on real customer photos.
- **Compare a customer photo with every photo of a lot, not the first one.** On real customer photos the
  right lot is in the top 3 for 16 of 16 with "best of the lot's photos" vs 13 of 16 with the first photo
  only; on catalog photos the same lot comes first 75% vs 67%. The D4 photo path does this (all `image*`,
  `label:*`, `vframe:*` vectors), and its verdict call looks at up to 3 photos per lot.
- **Do not use one multi-image vector per lot** (several photos in one embedContent call): it is clearly
  worse (right lot first 56% vs 75% on customer photos). Averaging photos blurs what tells lots apart.
- **Do not add DINOv2**, alone or fused with Gemini: fusion did not beat Gemini alone (MRR 0.80 vs 0.88).
- Every vector D4 writes records its model and format (`product_embeddings.model`, `model_version = f2`).

Both models below saw the same 512 px copies of the photos (fresh Gemini vectors, 3072 dims), so the
comparison is like for like. Spend for the Gemini vectors: USD 0.22 (491,232 image tokens).

## A. Labelled catalog pairs

Pair classes (from the catalog and the truth cards):

| Class | Meaning | Pairs |
|---|---|---|
| same lot | two photos of the same lot | 307 |
| same variety | first photos of two lots with the same variety name (different blocks) | 163 |
| look-alike | different varieties with the same base colour and the same family (e.g. two white Italian marbles) | 267 |
| different | different base colour | 300 |

The truth-card look facts read from photos (vein style, lightness) exist only for D1's 30-lot sample on
the local copy, so "look-alike" uses colour + family. That makes look-alikes a little easier than true
look-alikes; the ordering of the models is what counts here.

Mean cosine similarity per class and AUC (chance that a pair of the first class scores higher than a pair
of the second; 0.5 = cannot tell them apart, 1.0 = always):

| Model | same lot | same variety | look-alike | different | AUC same lot vs look-alike | AUC same variety vs look-alike | AUC look-alike vs different |
|---|---|---|---|---|---|---|---|
| **gemini-embedding-2, one photo** | 0.936 | 0.893 | 0.856 | 0.786 | **0.916** | **0.736** | **0.825** |
| DINOv2-base, mean of patch tokens | 0.829 | 0.709 | 0.645 | 0.565 | 0.864 | 0.632 | 0.676 |
| DINOv2-base, CLS token | 0.752 | 0.618 | 0.543 | 0.474 | 0.808 | 0.606 | 0.624 |

(The vectors stored in the local DB, made from the full-size photos, give the same order: AUC 0.898 /
0.680 / 0.810.)

Leave one photo out (the lot's second photo is the query, every lot is a candidate, the query photo
itself is removed): is the top lot the same lot / the same variety?

| Method | same lot first | same variety first |
|---|---|---|
| gemini, first photo of each lot | 67.1% | 76.5% |
| **gemini, best of each lot's photos** | **74.6%** | **84.4%** |
| DINOv2 mean, best of photos | 63.8% | 70.7% |
| DINOv2 CLS, best of photos | 52.1% | 60.6% |

Same-variety vs look-alike (AUC 0.74) is the hard part for every model: blocks of one variety differ
almost as much as two similar varieties do. That is why D4 does not trust the vector alone: the verdict
model compares photos side by side, and the attributes read from the photo must agree with the lot's card.

## B. Real customer photos

16 customer-photo cases of the test set (11 distinct photos: close-ups, installed, screenshots) with a
known right lot (AI-made labels, not yet checked by a person):

| Method | right lot first | in top 3 | in top 10 | MRR |
|---|---|---|---|---|
| gemini, first photo of each lot | 75.0% | 81.3% | 100% | 0.802 |
| **gemini, best of each lot's photos** | **75.0%** | **100%** | **100%** | **0.875** |
| gemini, one multi-image vector per lot (3 photos) | 56.3% | 68.8% | 81.3% | 0.661 |
| gemini best-of or multi, whichever is higher | 75.0% | 100% | 100% | 0.875 |
| DINOv2 CLS, best of photos | 62.5% | 62.5% | 68.8% | 0.647 |
| DINOv2 mean, best of photos | 56.3% | 62.5% | 75.0% | 0.611 |
| fusion (gemini best + DINOv2 mean, rank fusion) | 75.0% | 81.3% | 100% | 0.803 |

16 cases is a small set: the ordering agrees with part A, the exact percentages will move.

## C. Photo-kind check (before any search)

41 distinct customer photos of the test set with a labelled kind (29 close-ups, 5 in use, 2 screenshots,
5 not a product), natural-stone kind words, `cli/run-media-eval.ts --task kinds`:

| Classifier | 4-kind accuracy | "not a product" caught | product photos wrongly stopped | p50 / p90 time | cost (41 photos) |
|---|---|---|---|---|---|
| **Gemini Decisions API** (`gemini-decision-1`, low resolution) | 80.5% | 5 / 5 | 0 | **0.86 s / 1.9 s** | **USD 0.002** |
| Photo-reading model (`gemini-3.5-flash`, JSON enum) | 90.2% | 5 / 5 | 0 | 3.6 s / 6.0 s | USD 0.19 |

Both make the decision that matters (search or not) without a mistake on this set. The Decisions API
mixes up close-up and screenshot more often (6 vs 2), which changes nothing for the search. It is the
default (`kindClassifier: decision`), with the photo model as the automatic fallback. 5 "not a product"
photos is a small sample: re-check on more when D5 labels arrive.

## Caveats

- DINOv2 is strong on shape and texture and weak on colour (arXiv 2503.09867); a colour feature next to
  it was not tried. A material-tuned model (MaRI, Φeat) was not available as open weights that run here.
- One run, fixed seed for the sampled pairs; differences under ~3 points on A are within noise.

## Recommendation

1. Keep `gemini-embedding-2` single-photo vectors for every catalog photo and score a lot by its closest
   photo (search already does). Index product-video frames the same way (`vframe:*`, the owner-started run).
2. No multi-image lot vector, no DINOv2, no fusion: each is weaker or equal and adds a vector space to keep.
3. Revisit when person-checked photo labels exist (D5): a material-tuned model or a colour feature next to
   Gemini only if it wins on those.

## Spend

Gemini vectors for this comparison USD 0.22; photo-kind comparison USD 0.19; DINOv2 free (local).
