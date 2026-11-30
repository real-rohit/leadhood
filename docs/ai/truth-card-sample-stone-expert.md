# Truth-card photo reader: sample check, Stone eXpert

Date: 2026-11-24. Package D1 (product truth cards). Run on the LOCAL database copy of the Stone eXpert catalog (photos fetched from the public media host); nothing written to prod.

## How to check

Open each lot in Products, look at its photos, and tick the last column when the AI values are right. Each cell is the AI read with its confidence (0-100). "?review" = below the review bar (0.70), sent to the review queue. "⚠conflict" = a confident read that disagrees with the catalog feed; the feed value is kept until a person decides. Values outside the allowed lists were dropped before saving.

## Run

| Item | Value |
|---|---|
| Lots read | 30 of 30 picked (spread over the categories by size) |
| Model | gemini-3.5-flash (truth-card model setting; prod's photo-reading model is gemini-3.5-flash) |
| Photos per lot | up to 6 (all photos of the lot, not one per variety); videos skipped |
| Spent | USD 0.7587 (from ai_usage_logs) |
| Cost per lot | USD 0.0253 (measured) |
| Full catalog estimate | 345 live lots, 1451 photos: about USD 8.65 at the measured cost per lot (the token estimate says USD 5.99) |
| Values set by AI / sent to review / dropped | 217 / 5 / 0 |
| Open review items in this sample | 5 (5 conflicts with the feed) |
| AI base colour agrees with the feed colour | 17 of 20 lots that have a feed colour |

## Values to verify

| Lot | Photos | Feed colour | stone type | base colour | tone | lightness | vein colour | vein style | pattern size | contrast | suited uses | photo kinds | USD | OK |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Agora Beige (Italian Marble - Block 192) | 5 | grey | marble (98) | grey (95) | neutral (85) | light (95) | white, grey (90) | spider (85) | fine (85) | low (90) | flooring, wall cladding, bathroom vanity, table top, feature wall (90) | installed, full_slab (95) | 0.0237 | ☐ |
| Bianco (Italian Marble - Block 1103) | 5 | — | marble (95) | beige (90) | warm (90) | light (90) | white (85) | spider (85) | fine (90) | low (90) | flooring, wall cladding, bathroom vanity, table top, feature wall (85) | full_slab (95) | 0.0227 | ☐ |
| Black Markino (Italian Marble - Block 6/2134) | 3 | black | marble (98) | black (98) | neutral (85) | dark (98) | white, grey (95) | spider (88) | fine (92) | high (95) | flooring, wall cladding, bathroom vanity, table top, feature wall (90) | full_slab (95) | 0.0399 | ☐ |
| Bottochino (Italian Marble - Block 11/1109) | 4 | — | marble (98) | beige (92) | warm (92) | light (92) | white, beige (88) | cloudy (85) | fine (85) | low (90) | flooring, wall cladding, bathroom vanity, staircase, table top, feature wall (88) | full_slab (95) | 0.0194 | ☐ |
| Breccia Versilia (Italian Marble - Block 2/1999) | 4 | beige | marble (95) | beige (95) | warm (90) | light (95) | brown, red, gold (85) | brecciated (90) | medium (85) | medium (85) | flooring, wall cladding, bathroom vanity, table top, feature wall (85) | full_slab (95) | 0.0206 | ☐ |
| Butterfly Onyx (Italian Marble - Block 1/012) | 4 | beige | onyx (95) ⚠conflict | yellow (90) ⚠conflict | warm (95) | mid (90) | brown, white, gold (90) | wavy (90) | bold (90) | medium (85) | wall cladding, feature wall, bathroom vanity, table top (85) | full_slab, slab_stack (95) | 0.0222 | ☐ |
| Castle Grey (Italian Marble - Block 307) | 4 | — | marble (98) | grey (95) | warm (80) | mid (90) | white, brown (90) | spider (85) | bold (85) | medium (85) | flooring, wall cladding, bathroom vanity, table top, feature wall (85) | full_slab (95) | 0.0174 | ☐ |
| Crema marfill (Italian Marble - Block 457) | 2 | beige | marble (95) | beige (95) | warm (95) | light (90) | white, beige (85) | spider (85) | fine (85) | low (90) | flooring, wall cladding, bathroom vanity, table top, feature wall (85) | full_slab (95) | 0.0111 | ☐ |
| Fandy blue (Italian Marble - Block SRS-680) | 6 | blue | marble (95) | blue (95) | cool (90) | light (90) | white, gold, brown, grey (85) | wavy (85) | medium (85) | medium (85) | flooring, wall cladding, bathroom vanity, staircase, table top, feature wall (90) | installed, full_slab (95) | 0.0261 | ☐ |
| Honey Onyx (Italian Marble - Block 1/08) | 3 | white | onyx (95) ⚠conflict | yellow (95) ⚠conflict | warm (95) | mid (90) | white, brown, red (90) | spider (85) | medium (85) | medium (85) | feature wall, wall cladding, bathroom vanity, table top (85) | full_slab, slab_stack (95) | 0.0225 | ☐ |
| Immersion Grey (Italian Marble - Block 954) | 5 | — | marble (95) | grey (95) | neutral (85) | mid (90) | white (95) | spider (90) | medium (85) | medium (90) | flooring, wall cladding, bathroom vanity, table top, feature wall (85) | full_slab (95) | 0.0233 | ☐ |
| Lilac White Marble (Italian Marble - Block 1/1922) | 5 | — | marble (98) | — | cool (92) | — | grey, black, gold, brown (92) | linear (88) | — | — | — | full_slab, installed (95) | 0.0228 | ☐ |
| Olivium Grey (Italian marble - Block EMG 2161) | 1 | — | marble (98) | grey (95) | warm (80) | dark (90) | white (95) | spider (90) | medium (85) | high (90) | flooring, wall cladding, bathroom vanity, table top, feature wall (85) | full_slab (95) | 0.0332 | ☐ |
| Premium Grey (Italian marble - Block 3/2031) | 6 | — | marble (95) | grey (95) | warm (85) | mid (85) | white (90) | spider (85) | fine (85) | medium (85) | flooring, wall cladding, staircase, kitchen top, feature wall, bathroom vanity, table top (90) | full_slab, installed (95) | 0.0223 | ☐ |
| Royal Perlato (Italian Marble - Block 306 a) | 4 | beige | marble (95) | beige (95) | warm (90) | light (95) | beige, pink, brown (85) | spider (85) | fine (90) | low (90) | flooring, wall cladding, bathroom vanity, staircase, table top, feature wall (85) | full_slab (95) | 0.0243 | ☐ |
| sofita gold (Italian Marble - Block 65) | 6 | beige | marble (95) | beige (95) | warm (95) | light (90) | brown, gold (90) | spider (90) | medium (85) | medium (85) | flooring, wall cladding, kitchen top, bathroom vanity, feature wall (90) | full_slab, installed (95) | 0.0239 | ☐ |
| Statuario (Italian Marble - Block 8/1687) | 4 | white | marble (95) | white (95) | cool (85) | light (95) | grey (95) | linear (85) | medium (85) | medium (85) | flooring, wall cladding, bathroom vanity, feature wall (85) | full_slab (95) | 0.0442 | ☐ |
| Alaska (Alaska Granite - Block 4/1442) | 6 | red | granite (95) | grey (85) ⚠conflict | warm (90) | mid (90) | gold, white, grey, brown (90) | brecciated (95) | bold (95) | medium (90) | flooring, wall cladding, kitchen top, bathroom vanity, outdoor, feature wall (90) | full_slab, installed (95) | 0.0280 | ☐ |
| ALASKA PINK (Alaska Granite - Block 7/2234) | 6 | pink | granite (98) | pink (95) | warm (95) | mid (90) | black, grey, brown, white (90) | brecciated (85) | bold (90) | high (95) | flooring, wall cladding, kitchen top, bathroom vanity, table top, feature wall (90) | full_slab (95) | 0.0262 | ☐ |
| Azul gray (Alaska Granite - Block 10/986) | 6 | grey | granite (95) | grey (90) | cool (85) | mid (85) | black, grey, white, green (90) | wavy (90) | bold (90) | high (95) | kitchen top, bathroom vanity, wall cladding, flooring, feature wall, table top (90) | full_slab (95) | 0.0253 | ☐ |
| Azul white (Alaska Granite - Block 4/1453 A) | 6 | grey | granite (95) | grey (95) | cool (85) | mid (85) | grey, black, white (90) | wavy (85) | bold (90) | high (90) | kitchen top, bathroom vanity, flooring, wall cladding, feature wall, table top (85) | full_slab (95) | 0.0255 | ☐ |
| capichino white (Alaska Granite - Block 2/2009) | 6 | white | granite (98) | white (95) | neutral (85) | light (90) | black, grey, brown (90) | spider (85) | bold (90) | high (95) | kitchen top, bathroom vanity, flooring, wall cladding, table top, feature wall (90) | full_slab (95) | 0.0251 | ☐ |
| Exotic Pink (Alaska Granite - Block 5/1635 B) | 6 | — | granite (95) | pink (90) | warm (90) | mid (85) | black, grey, white, pink, brown (90) | crystalline (90) | bold (95) | high (95) | kitchen top, bathroom vanity, table top, wall cladding, feature wall (85) | full_slab (95) | 0.0290 | ☐ |
| Monalisha (Alaska Granite - Block 4/2086 A) | 6 | white | granite (98) | white (95) | neutral (85) | light (95) | grey, black, brown (90) | crystalline (85) | bold (90) | high (90) | kitchen top, bathroom vanity, flooring, wall cladding, table top, feature wall (90) | full_slab (95) | 0.0235 | ☐ |
| absolute black (Normal Granite - Block SRS-06) | 3 | black | granite (95) | black (98) | neutral (90) | dark (98) | none (95) | plain (95) | fine (85) | low (95) | flooring, wall cladding, kitchen top, bathroom vanity, staircase, table top, feature wall (90) | slab_stack, full_slab (95) | 0.0176 | ☐ |
| Imperial Red (Normal Granite - Block SRS-02) | 1 | red | granite (95) | red (95) | warm (90) | mid (85) | black, brown (85) | speckled (95) | fine (85) | medium (85) | flooring, wall cladding, kitchen top, bathroom vanity, staircase, table top, outdoor, feature wall, monument (85) | full_slab (95) | 0.0351 | ☐ |
| Paybal Lapato (Normal Granite - Block 9/1752) | 5 | black | granite (95) | black (95) | warm (85) | dark (95) | brown, beige, white, grey (90) | brecciated (90) | bold (95) | high (90) | kitchen top, bathroom vanity, table top, feature wall, wall cladding, flooring (85) | full_slab (95) | 0.0192 | ☐ |
| Absolute Black (Granite Marble - Block s4) | 3 | — | granite (95) | black (98) | neutral (85) | dark (98) | none (90) | plain (85) | fine (90) | low (95) | flooring, wall cladding, kitchen top, bathroom vanity, staircase, table top (90) | slab_stack, full_slab (95) | 0.0365 | ☐ |
| Himalayan onyx (Indian - Block 23/25) | 4 | — | marble (93) | off-white (92) | neutral (85) | light (95) | grey, black (92) | wavy (95) | bold (88) | medium (90) | flooring, wall cladding, bathroom vanity, feature wall, table top (88) | full_slab (95) | 0.0210 | ☐ |
| aspur (Indian Marble - Block 244) | 6 | brown | marble (98) | brown (95) | warm (85) | mid (90) | brown, grey (90) | linear (98) | medium (90) | medium (90) | flooring, wall cladding, bathroom vanity, feature wall (90) | full_slab, installed (95) | 0.0269 | ☐ |

## What the sample shows

Read by the builder from the table above (not yet checked against the photos by a person; that is the ☐ column).

| Finding | Detail | What it means |
|---|---|---|
| Real catalog errors caught | Butterfly Onyx and Honey Onyx sit in category "Italian Marble", so the feed says stone type marble; the reader says onyx (95) and yellow, not beige / white. Both went to review as conflicts, feed value kept | The conflict rule works and finds wrong catalog data; an owner decides |
| Colour agrees with the feed | 17 of 20 lots that have a feed colour; the 3 others are conflicts in review (the two onyx lots, and Alaska Granite 4/1442: feed red, reader grey) | Reader colour is usable to fill the 10 of 30 lots that have no feed colour |
| Confidence runs high | Almost every value is 0.80-0.98; only 5 values of 30 lots went to review, all of them conflicts, none for low confidence | The 0.70 review bar sends little to people. Calibrate on the person check below before trusting AI values in hard filters; raising the bar (Settings → review threshold) is one click |
| "spider" vein style is over-used | 12 of 30 lots, including beige and grey marbles that look cloudy | Check those rows first; tighten the vein-style hint or merge spider / cloudy if the person check agrees |
| Suited uses are not discriminative | Nearly every lot gets flooring, wall cladding, bathroom vanity, table top, feature wall | Changed in the preset: suited uses stay on the card but are no longer part of the search text. Real fit rules come from D2 |
| One lot read thin | Lilac White Marble: no base colour, lightness, pattern size, contrast or uses returned | Re-read or fill by hand; its photos may be of an installed floor only |
| Name vs reader | "Himalayan onyx" (Indian) read as marble (93), off-white | Either a trade name or a reader error; a person decides |

## Cost

- This sample: USD 0.76 for 30 lots and 135 photos on gemini-3.5-flash (USD 0.025 per lot, 6 photos max, photos resized to 1280 px).
- Whole live catalog (345 lots, 1,451 photos, 6 per lot max): about USD 8.65 at the measured rate, under the USD 15 cap. A run stops at its budget and can be resumed.
- Owner / admin start it from Products → Truth cards → Fill cards (or MCP `start_truth_card_extraction`); truth cards must be switched on first. Not run on prod.

