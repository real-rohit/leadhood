# Forms: Grid field, offline fill, entry draft — plan

29 Oct 2026. Three gaps only. Forms, FMS (Task Engine) and Checklists stay separate
modules that can link to each other; nothing here merges them. Every owner setting
below is reachable from the owner's own Claude via MCP (main USP), not only the web UI.

## G — Grid (matrix) field

New field type `grid`: fixed **rows** (e.g. Machine 1..10) × **columns** (each column is a
small field: text, number, integer, boolean, select, date). One answer per cell.

- Definition: `{ type: 'grid', rows: [{key,label}], columns: [OpsFieldDefinition (simple types)] }`.
- Payload: `{ [gridKey]: { [rowKey]: { [colKey]: value } } }`.
- Server validation: rows/columns known, column types only, required = every row's
  required columns filled, min/max per column.
- Formulas: `{grid.row.col}` for one cell, `sum({grid.*.col})` for a column (formula util).
- CSV export / flatten: one column per cell (`grid · row · col`), like repeat flatten.
- Show-if on the whole grid; no show-if inside cells (keep v1 small).
- Web builder: rows list + columns list editor; fill = table. Mobile fill = one card per row
  (a wide table is unusable on a phone).
- MCP: `OPS_FIELD_ITEM` documents `rows`/`columns`; create/update/get/submit/list_submissions
  already pass fields and payload through, so only the description + validation change.
- Not in v1: grid inside subform/repeat, lookup/file/formula columns.

## O — Offline fill (mobile)

Worker fills and taps Submit with no net → entry saved on the phone, sent later.

- Form cache: when a form opens online, keep its definition (+ lookup options it showed,
  units list) in SQLite `ops_form_cache`. Forms list shows cached forms when offline.
- Outbox: SQLite `ops_submit_queue` {id, formId, payload, files, editId, taskId, createdAt,
  tries, lastError}. Submit with no net → row in queue, "Saved, will send when online".
- Sender: on app open + network back + pull-to-refresh, send in order; on success remove.
- Files/photos: stored as local paths in the row, uploaded first when sending.
- **Double-submit guard**: each queued entry carries a `clientSubmissionId` (uuid); server
  stores it on the submission with a unique index and returns the existing one on retry.
  This is the one backend change (additive column + `IF NOT EXISTS` migration).
- Failures the server refuses (unique clash, form archived, required changed): row stays
  as "Needs fixing", worker opens it, edits, sends again. Never silently dropped.
- "Pending (3)" badge on the forms list; owner sees nothing until it arrives (by design).
- Task Engine step forms: **not in v1**. A step submit moves the chain and picks the next
  person — doing that late from a phone can clash with what happened meanwhile. Step forms
  keep needing the net; we show a clear "No internet — this step needs net" message.
- Owner switch: form setting `allowOffline` (default on for standalone forms), settable
  from web + `update_ops_form` over MCP.
- Formulas: shown live on the phone already (ops_formula.dart); server recalculates on arrival.

## D — Entry draft (half-filled save)

- Mobile: every change autosaves to SQLite `ops_entry_drafts` {formId, editId|taskId, values,
  updatedAt} (same idea as chat_drafts). Reopen form → "Continue your draft?" Continue /
  Start fresh. Removed on successful submit (or queued).
- Web: same autosave in browser storage per user + form.
- Drafts stay on the worker's own device (no server rows, no owner view) in v1. Owner/MCP
  visibility of drafts = later, only if asked.
- Draft keeps for 30 days.

## Slice order (approval stop after each)

1. **D1** mobile entry draft (no backend change).
2. **D2** web entry draft.
3. **O1** backend `clientSubmissionId` + idempotent submit + `allowOffline` setting + MCP text.
4. **O2** mobile form cache + outbox + sender + pending badge + "needs fixing" screen.
5. **G1** backend grid type: validation, formulas, CSV flatten, MCP description.
6. **G2** web builder + web fill.
7. **G3** mobile fill (row cards), offline-safe since it is plain payload.

All commits `[skip apk]`; one APK at the end with a build-number bump.

## Open questions for the owner

1. Offline for Task Engine step forms — OK to leave out of v1?
2. Grid: are the rows always fixed in setup, or should the worker be able to add rows?
   (Adding rows = the existing repeat group; grid = fixed rows.)
3. Offline on by default for every standalone form, or owner turns it on per form?
