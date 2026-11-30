# Masters (dynamic master lists) — plan

5 Nov 2026. Plan only, nothing built. First customer use: Shree Ram Stone's **Quality master**
(stone variety → category). Built generic so any owner, any industry, can keep any master
(quality, factory, machine, party, chemical, product, size…) and manage it from the app or
from their own AI over MCP.

## Why

- Quality is typed or picked from **4 separate dropdowns** today: BLOCK FORM (62 options),
  BLOCK ARRIVAL FORM (63), Warehouse (77), Dispatch (151). The same stone is spelled up to 5
  ways (Botticino / Bottochino / Botochino / Botachino block). 646 old answers.
- Category is a second, separate dropdown in each form with different lists
  ("Egyptian Marble", "EgyptianMarble", "egyptian marble", "Imported", "Normal granite").
  306 of 388 blocks have no category, and the filled ones conflict (Pyramid in two).
- Cost per sq ft by quality / category, recovery by quality, stock by category — none of it
  works until one name means one thing.

## Principle

A master is **an ordinary form marked as a master**. Its entries are the list items; its
questions are the item's attributes (Category, Rate per sq ft, Thickness list, Density…),
added and changed by the owner like any form. Other forms use it through a **lookup**
question (exists today: `referenceFormId`, `lookupLabelKeys`, `lookupFillMap`,
`lookupQuickAdd`). Nothing about stone is in code.

Attributes are read **live** from the master in reports and costing, so moving a quality to
another category regroups all old data at once. Slips also keep a copy at submit time
(`lookupFillMap`) for history and offline use.

## Slices

| # | Slice | What the owner gets | Data change |
|---|---|---|---|
| M1 | **Master forms** | Any form can be marked "Master". Operations → Masters lists them; each opens as an editable table (add, edit, mark inactive, search), not a slip list. Name question is unique. Inactive items stay on old slips but leave the dropdowns. | `ops_forms.settings.master` (`{ nameKey, aliasKey? }`), no new table |
| M2 | **Also-called names + matching** | Each item has an "Also called" list (spellings, short names). One matcher (normalise case/spaces/symbols, gray=grey, aliases, close spelling) used by the bot, MCP, imports and M3. Names that match nothing go to a "New names to check" list on the master. | aliases stored as an answer on the master entry |
| M3 | **Turn a question into a master lookup** | Pick a form question (e.g. Warehouse → Quality Name) and a master. Preview every old answer: exact / spelling / unknown, with counts. The owner maps unknowns (to an item, or "create new item"), then applies. Old answers become lookups; the typed text is kept in the slip's version history (`ops_form_submission_versions`), so it can be undone. The form's Category question becomes a fill from the master. | rewrites payloads with backup + versions; question type select → lookup |
| M4 | **Merge items** | "Silviya" merged into "Silvia": every slip that points to it is re-pointed, its name becomes an alias. | payload re-point + version rows |
| M5 | **Master attributes in reports and costing** | Cost keys (`ops_cost_keys`) and dashboards can use a master attribute through a lookup (Block → Quality → Category). Owner gets cost per sq ft, recovery, stock and dispatch by quality or category at any level. | cost-key path `field.attribute`; no new table |
| M6 | **MCP + hints + i18n** | Owner's AI can list masters, add/edit items, add aliases, merge, preview and apply a conversion, and read the "new names" list. Masters page gets its MCP hints entry and English/Hinglish/Hindi titles. | — |

Order: M1 → M2 → M3 (gives clean data) → M4 → M5 (gives the numbers) → M6 alongside each.
Each slice adds its MCP tools in the same change (repo rule).

### MCP tools (M6)

Reuse `list_ops_forms`, `submit_ops_form`, `update_ops_form_submission` for master entries.
New: `list_ops_masters`, `get_ops_master` (items + attributes + new-names list),
`add_ops_master_alias`, `merge_ops_master_items` (preview first), `preview_master_conversion`,
`apply_master_conversion` (confirm=true), `set_ops_form_master`.

## After M1–M3: block data cleanup (separate plan)

With clean quality and category, the block clean-up from the 5 Nov audit can run:
old answers under old keys (Dressing 31, BLOCK FORM 32, Cutting Main Forma readings),
"Ab block aage kahan" from each block's next slip, Factory master (same M1–M3 path),
the 215 blocks at Gantry with no slip, warehouse/dispatch block numbers not in BLOCK FORM,
and 17 chain records with an open Fiber task but no current step.

## Shree Ram Stone: Quality master seed (owner's list, 5 Nov)

Categories: Italian Marble, Alaska Granite, Normal Granite, Granite Marble, Indian Marble.
Items and aliases from the owner's list. Owner decisions on names found in data:

| Found in data | Becomes |
|---|---|
| Silvia, Silviya, Silvia C | Silvia |
| Banswara, Baswara | Banswara |
| Banswara white, Baswara white | Banswara White |
| (new) | Banswara Black |
| Grey Pito, Gray fito | Grey Pito |
| Crema white, Cerma white | Crema White |
| Armani brown, Armani bronz | Armani Brown |
| Onochinto | Breccia Onichita |
| AUTOMAN BAG | Ottoman Beige |
| Alaska Granite (as quality) | Alaska Granite (its own quality) |
| Tiger, Roma blue, Green Forest, Pebble Black, Moca Cream, Ice Grey | own qualities, category to be set |

### Still open (owner)

1. Keep "Egyptian Marble" / "Imported" as categories, or only the five above?
2. Names listed under two categories: Patagonia White, Venatino White, Absolute Black,
   Moon White, Ten Brown, Lilac White.
3. "Grey" (44 answers) — one quality called Grey, or which Grey?
4. Marquina Black — Italian (Black Marquina) or Normal Granite (Markino Black)?
5. Perlato, Gold, Exotic, Mona Lisa Dimension, Galala / Galala block, Agora.
6. Category for the new qualities in the table above.
7. Dropdown-only names never in the list: Urzay, Urzay Pito, Ice Urzay, Baghera, Blue Jeans,
   Carrara White, Kayampura Black, MMPL, Olacash, Paradise, Paradise Brown, Diana Pattern,
   MP Black Granite, Black Granite, Beswad Marquina Black, Alaska Brown, Krmershen grey.
8. "test" entries — delete.

With M2, anything left open can sit as "category not set" and be fixed later from the
Masters page or MCP; it does not block M1–M3.

## Progress

- **M1 built (5 Nov 2026, branch `ranveer`, not pushed).** `settings.master = { nameKey }` on
  any form (name question forced required + unique); inactive item = `consumed_at` set, so it
  leaves every lookup and stays on old slips; master lookups show the item name only.
  REST `operations/masters` (list, get, `PUT :id/setup`, items add / edit / active; changes
  need the owner's "forms" permission). Web: Operations → Setup → Masters (list, make a
  master, editable A–Z table, search, show inactive). MCP: `list_ops_masters`,
  `get_ops_master`, `set_ops_form_master`, `save_ops_master_item`,
  `set_ops_master_item_active`; hints + flow-building guide line. No migration.
  Checked on the local DB through the API and the browser. Mobile has no Masters screen yet
  (its lookups already drop inactive items).

- **M2 built (5 Nov 2026, branch `ranveer`, not committed yet).** `settings.master` also holds
  `aliasKey` (the "Also called" question, default `also_called`, added as a textarea when a form
  becomes a master or when the owner clicks "Add question" on an older master) and `newNames`
  (max 200, newest first, with count and source). One matcher (`master-match.util.ts`): case,
  spaces, symbols and gray/grey ignored; result `exact` / `alias` (safe to accept) or `spelling`
  (close, ≤1 typo under 9 letters, ≤2 above, names under 5 letters must match exactly — person
  confirms) or `none` with up to 3 suggestions. `record` puts `none` / `spelling` names on the
  "New names to check" list; adding an item or alias that covers a name clears it. REST:
  `POST operations/masters/:id/match`, `/items/:itemId/aliases`, `/new-names/dismiss`. MCP:
  `match_ops_master_names`, `add_ops_master_alias`, `dismiss_ops_master_new_name`; `get_ops_master`
  now returns `aliases` per item and `newNames`. Web: New-names card (same as…, add as spelling,
  add as item, remove) on the master page. No migration. The bot/import callers of the matcher come
  with M3 (conversion preview) — nothing else calls it yet.
  Checked: matcher + setup unit tests pass. Not yet: type check of forms.service / frontend, and a
  click-through (memory: swap was 2.4 GB, so no compile or server was started).

- **M3 built (5 Nov 2026, `ranveer`, not committed).** `preview_master_conversion` /
  `apply_master_conversion` / `undo_master_conversion` (REST `operations/masters/convert/*`).
  Works on a dropdown or short-text question (also in groups and repeat slots `key_1…`). Every
  distinct typed answer must be matched (exact / also-called) or mapped by the owner (item, or
  `__new__` = add it to the master); close spellings only with `acceptSpelling`. The question
  becomes a lookup (`pullAnswerFromKey` = name, `lookupFillMap` from the chosen details), old
  answers become links (`{submissionId, value}` when answer-pull is on, else the id), details are
  filled only into empty answers unless `overwriteFill`. One transaction; each changed slip gets a
  version row; the event `master_conversion` keeps old values + the old question for undo.
  Web: "Use this list in a form question" card on the master page. Not wired: the "Category
  question becomes a fill" is the `fillMap` choice in that card.
- **M4 built.** `merge_ops_master_items` (REST `:id/merge`): counts first, `confirm` moves every
  lookup answer in every form (and `linked_submission_ids`) to the kept item, the removed item's
  name + spellings become spellings of the kept one, the removed item is soft-deleted, event
  `master_merge` lists the re-pointed slips. No undo button (versions of each slip exist).
- **M5 built (cost side).** `get_ops_cost_report` groupBy `master`, groupField
  `"<cost level or @slip>|<lookup question key>|<master detail key>"` (e.g. `Block|quality|category`),
  also in the web cost report's group-by list. NOT done: cost per sq ft by quality (needs the
  area per block as denominator; the report only sums stock quantity) and stock / dispatch
  dashboards by master detail (form analytics group by a lookup still shows the picked name,
  not its category).
- **M6.** Hints (`masters.match/alias/convert/merge`, `stock.costByMaster`) and Hinglish/Hindi
  titles added with each slice; tools: `list_ops_masters`, `get_ops_master`, `set_ops_form_master`,
  `save_ops_master_item`, `set_ops_master_item_active`, `match_ops_master_names`,
  `add_ops_master_alias`, `dismiss_ops_master_new_name`, `preview/apply/undo_master_conversion`,
  `merge_ops_master_items`.
- **Checks (5 Nov):** backend and frontend `tsc --noEmit` clean, master unit tests (27 incl. MCP
  catalog) pass, hints check OK, new SQL shapes checked on the local DB. Not done: running the
  app and clicking through (no server started; memory).
