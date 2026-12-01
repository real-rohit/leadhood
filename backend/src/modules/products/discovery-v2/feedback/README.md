# Teach product search (chat brain v3, package D5)

Teaching product search becomes a side effect of normal work. Works only while engine v2 is on
(`organizations.settings.discoveryV2.enabled`) and `organizations.settings.discoveryFeedback.enabled`
(default on). Generic: no industry words; the request key drops only everyday English / chat Hinglish filler.

## What a tap changes

Under an AI reply that came from an engine v2 search (web inbox, mobile chat): **Right**, **Wrong, it is
this one** (product picker with search and photos), **We do not have this**, **Not a product request**;
optional note; undo for `undoSeconds` (default 120).

| Verdict | Stored | Elsewhere |
|---|---|---|
| right | positive pair (request ↔ shown lot) | — |
| wrong | positive pair (request ↔ right lot), negative pairs (request ↔ wrongly shown lots) | alias draft in catalog knowledge (D2) for each name-like word the customer used (`term` constraints); truth-card suggestion in D1's review queue when a card value is given (`attributeFix`); a proposal when the right lot's card contradicts a must-have the customer said |
| not_have | negative pairs for the shown lots | not-stocked draft in D2 |
| not_request | the feedback row only | — |

Who: `whoMayGive` (everyone / managers / owner_admin). Feedback from `autoApplyRoles` (default owner,
admin) applies at once (pairs active, D2 drafts approved when the giver may approve); from anyone else it
waits in the corrections queue. Agents only see their own chats (team scope like the inbox).
Every accepted correction becomes a permanent test case (`discovery_feedback_cases`, D6 `DiscoveryCase`).

## The correction step (`correction-step.util.ts`, `discovery-feedback-engine.hook.ts`)

Bounded and explainable, no model, no fine-tuning. On bootstrap the hook wraps `DiscoveryV2Service.search`
on the instance (port, test box, MCP, D6 runner all get it; engine code untouched; idempotent).

- Request key = request words without filler, sorted (`request-key.util.ts`); numbers kept.
  Match = equal key, or ≥ 3 words and word overlap ≥ 0.8 with the same numbers.
- Positive pairs of a matching key put the corrected lot first (at most 2), verdict fits, line
  "X shown first: corrected by the owner on 2026-11-24 for "…"". A lot the engine did not return is
  fetched by name from the unwrapped engine (rules reranker, no model).
- Honest order wins: a corrected lot that breaks a must-have the customer stated in THIS request keeps
  that difference (fits_except) and goes after lots that meet every must-have.
- Negative pairs move the lot to the end (at most 5), never removed, only for that request pattern.
- Newest decision per lot wins. The list length stays the engine's.
- Shown in the owner's "test a request" box (`feedbackStep.lines`) and in `trace.feedback`.
- Setting off, no matching pair, or any error → the engine's result object unchanged.

## Automatic signals (`discovery-feedback-signals.service.ts`)

Hourly (off under `DISABLE_BACKGROUND_WORKERS`), and "Check chats now". Only proposals, never applied:
staff sent other products (message `productIds`) within an hour; the customer said "not this" or asked
the same again; a shown lot later had a proforma (lots on it), a visit stage or a sale / won (ledger
`outcome` events, first shown lot), with counts refreshed while pending.

## Corrections queue

Train your AI → Product search (`/dashboard/ai-training?tab=search`) and the phone (`/ai-training/search`):
pending / approved / rejected, kind and source filters, chat context, approve / edit / reject, bulk,
"changed N searches since approval", weekly summary, teaching in words ("when someone asks X, show Y",
"X means these lots"), settings. Decide = owner / admin, a person (MCP needs `confirm`; AI confirms refused).

## Test cases → new golden version

`cli/export-golden.ts --db <url> [--base d1] [--version d1-fbYYYYMMDD]` writes a NEW file
`ai-eval/discovery/golden/discovery-golden.<version>.json` (base cases unchanged + new correction cases,
catalog snapshot extended), marks the cases exported. Run it with `AI_EVAL_DISCOVERY_FILE=<file>`.

## D4 hook

`photo-verdict.port.ts`: `photoVerdictPort.register(listener)`; called with the search's customer photo
(`photo_ref`) on given / approved / undone verdicts of photo searches. D5 never touches D4's data.

## API / MCP / data

REST `products/discovery-feedback/*` (settings, conversations/:id, products, feedback, feedback/:id/undo,
proposals, proposals/decide, proposals/:id, proposals/:id/decide, teach, summary, signals/run).
MCP: `get_product_search_feedback`, `give_product_search_feedback`, `undo_product_search_feedback`,
`list_product_search_corrections`, `decide_product_search_correction`, `teach_product_search`,
`get_product_search_learning`, `get_/update_product_search_feedback_settings`.
Migration 0472: `discovery_feedback_searches`, `discovery_feedback`, `discovery_feedback_pairs`,
`discovery_feedback_proposals`, `discovery_feedback_cases`, `discovery_feedback_audit`, FORCE RLS on
`app.current_org_id` plus an org filter in every query.

## Checks

`npx jest src/modules/products/discovery-v2/feedback` (units + service); the DB spec needs
`DISCOVERY_FEEDBACK_TEST_DATABASE_URL` (local DB with 0472; checks RLS with a non-superuser role).
