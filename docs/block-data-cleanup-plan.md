# Block data cleanup — Shree Ram Stone (prod) — plan

6 Nov 2026. Read-only audit done on prod (org `shree-ram-stone`). Nothing changed yet.
Masters (M1–M6) is live on prod; no form is a master yet.

## What is wrong (counts from prod, 6 Nov)

**A. Same block entered twice** — BLOCK FORM has Pyramid blocks `1000`–`1019` (25–28 Oct,
weight in kg) and again as `1000/A`–`1019/A` (27 Oct, weight in tons). 20 pairs, both active.
`1013` says Alaska Granite, `1013/A` says Pyramid.

**B. Answers under old keys** (question was replaced, old answers stayed on the old key)

| Form | Old key → current key | Slips |
|---|---|---|
| BLOCK FORM | `quality` → `block_quality` (111 have both, same value) | 32 only old |
| Dressing | `kaunsa_block_kaatega` → `new_field_3` (Block Number) | 31 |
| Cutting Main Forma | `trolly_number`→`field`, `trolly_me_kitne_blocks_hai`→`field_2`, `block_number_2_1` / `field_4_1`→`field_3`, `field_5` / `machine_name`→`new_field_6` (Machine), `total_consumed_unit` | 3–21 each (20 Sep–5 Oct) |
| Fyber Main Form | `blue_kitna_laga` etc. → `blue` etc. | 1 (19 Sep) |
| Rasin | `caler_cast`, `regzin_25`, `follow_up_field`, `follow_up_field_3` | 1 (9 Oct) |
| Vacuum/tenex | `50_hardner` | 1 |

Key reuse (same key, meaning changed): Cutting Main Forma `new_field_6`/`new_field_7` held
readings 27 Sep–5 Oct; Vacuum `50_ragzine` label changed 50% → 35%; Rasin `new_field_2/3/4`.

**C. Mixed units** — BLOCK FORM weight: 333 in tons, 24 in kg (>100), 2 below 1.
Fyber `blue`/`hardner`: Gram and Kg. Vacuum pigment gram/kg, `wr_net` kg and meter.

**D. Missing answers on blocks** (388 blocks) — category 306, factory 169, arrival date 31,
size + weight 29, quality 7. Old stage slips without "Ab block aage kahan": Cutting 21/10
61 of 73, Cutting Main 33/40, Fyber 36/65, Vacuum 28/44, Dressing 31/34, Warehouse 111/111.

**E. Messy names** — quality spelled many ways in 4 dropdowns (see `masters-plan.md`),
factory names typed free text.

**F. Blocks not in BLOCK FORM** — Warehouse (98 slips) and Dispatch (90) hold the block
number as typed text; 84 + 73 of them are older stock never entered in BLOCK FORM
(e.g. `1/1278`, `11/1080`, `12/1882ab`, `4/2086 B + 1/1900`).

**G. Chain** — Production: 388 records, 335 running, 17 running with no current step.

Fine as is: `*__unit`, `*__filter`, repeat slots `key_1`/`key_2`, WhatsApp import fields on
Dispatch (`source_*`, `entry_status`). Split blocks (`-A`/`-B`, 52) have their parent closed.

## How (every step)

1. Back up the rows the step touches (copy to a `zz_backup_*` table + local file).
2. Preview: list of slips, old → new value, counts. Owner says yes.
3. Apply in one transaction; each changed slip gets an `ops_form_submission_versions` row
   so it shows in history and can be undone.
4. Re-run the check query; counts must drop to 0 (or to the owner-accepted rest).

## Steps

| # | Step | Needs owner |
|---|---|---|
| D0 | Backup of all block forms + Production chain | — |
| D1 | **Done 6 Nov.** Kept Vikram's 7 arrival slips + 20 blocks (Block Transfer links to them); took Sonu's chalan, tons, gaadi weight, gaadi no., mines (GE only), 1002 h=65, 1006 w=64, 1013 = Pyramid. Sonu's 7 arrival slips + 20 `/A` blocks removed via app (chains stopped, tasks gone). Backup `backups/block-cleanup/d1_backup_2026-11-06.jsonl`. Left: mines missing on 1004/1005/1007/1012/1015/1017; category Italian vs Egyptian (form help text says Pyramid = Egyptian); transfer nos 774–782 not in BLOCK FORM | — |
| D2 | Old keys → current keys (table B); key-reuse slips fixed by date | — |
| D3 | One unit per question (weight → tons; Fyber/Vacuum chemicals → kg) | units |
| D4 | Quality master (owner's list) → convert BLOCK FORM, Arrival, Warehouse, Dispatch quality to lookup; category fills from master | 8 open Qs in `masters-plan.md` |
| D5 | Factory master the same way; fill missing factory / arrival date from BLOCK ARRIVAL (by marka/chalan) | factory list |
| D6 | "Aage kahan" on old slips from the block's next slip | — |
| D7 | Old-stock blocks in Warehouse/Dispatch: add as "opening stock" blocks and link, or leave as text | choice |
| D8 | Chain: put the 17 stuck records (and any others) on the step their last slip says | — |
| D9 | Recount; check stock + cost report | — |
| — | 29 blocks without size/weight: list for the team to fill (no guessing) | — |
