# Lead Fields dictionary

One org-level dictionary of lead fields (name, phone, city, material, quantity, budget, timeline, …)
that every part of the CRM writes and reads through, instead of today's 15 places that each invent
their own key names.

- **Branch:** `feat/lead-fields-dictionary` (from `master` @ `ae44da4fa`, 2026-10-09)
- **Owner:** Harshit (ceo@shreeramexpo.in)
- **Status:** planning done, build not started — see `03-progress.md`

## Why

The new AI orchestration saves what it learns in `lead_states.facts` under whatever key a stage's exit
criteria or a customer type's required fields happen to use. Most of the CRM (follow-ups, filters,
inbox, mobile, task cards, quotes) still reads `lead_states.extracted_data` under different names. So:

- what the AI learns is invisible in most places;
- the same fact has 5-10 key names (`location` / `customerCity` / `fitterCity` / `companyCity` / …);
- exit criteria mix customer facts with system events that nothing ever produces, so leads get stuck;
- the AI is never told what a field means (no label/description in its tool), and saves rarely.

Details and evidence: `01-findings.md`. Design and phases: `02-plan.md`.

## Files

| File | What |
|---|---|
| `01-findings.md` | Deep dive: every store, every key surface, prod numbers, file:line references |
| `02-plan.md` | Target design, phases, open decisions |
| `03-progress.md` | Live checklist + dated log — read this first to resume |

## How to resume

1. Read `03-progress.md` (where we are, what's next, open decisions).
2. Check out `feat/lead-fields-dictionary`, merge `origin/master` in.
3. Each phase ships separately to `master` (Coolify auto-deploys `master`; the VPS has 2 cores and
   builds there — batch pushes).

## Ground rules

- Prod data changes (phase 5 backfill) only after a backup, a dry run and the owner's yes.
- Every new setting is also on MCP with the same permissions (`mcp-coverage/` rule).
- Nothing reads a store directly once its phase lands — always through the dictionary resolver.
