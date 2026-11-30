# AI Orchestration Redesign — Context & Decisions

> **⚠️ If you are a new agent picking this up, read `06-current-state-and-resume-guide.md` FIRST — not
> this file.** That file is the tight, current-as-of-now summary written specifically to prevent drift;
> this file is the original problem statement and early decisions (still accurate, but historical —
> `06` tells you what's changed since). After `06`, come back here for the full origin story if you need
> it, then `01` (pre-redesign architecture findings), `02` (the plan, kept current), `04` (market
> research), `05` (Act-loop extraction detail), `03` (full chronological log, longest/most detailed but
> not the place to start).

## Origin / the problem (in the owner's words)

Product is VentaIQ — a WhatsApp-first AI CRM for marble/granite MSMEs (e.g. Stone Expert, Kishangarh).
Owner (Harshit) has tried fixing AI orchestration twice already on other branches (`new-arc`, `crm-v4`)
and was not satisfied with either. Current complaint, paraphrased from Hinglish:

- The AI orchestration is a **"khichdi" (mess)**: there's a DAG-based process/goal view, AI agents,
  business rules, playbooks — "duniya bhar ka" (a whole world of stuff) — but it's all tangled together,
  not coherent.
- **AI chat quality is poor**: doesn't handle objections well, doesn't adapt to a variety of customer types.
- **Customer segmentation has "no accuracy"**: the AI does identify *some* segment, but it's arbitrary /
  inconsistent — not grounded in anything reliable.
- MCP server (VentaIQ CRM MCP, already connected to Claude) already exposes AI orchestration settings
  (behavior rules, playbooks, custom intents, etc.) for editing — but **editing settings is pointless if
  the underlying engine that's supposed to consume them isn't working properly**. Need to verify: are
  these settings even read into the live decision loop, or do they exist in DB/API only, disconnected
  from actual chat behavior?
- Expanded scope (added mid-conversation): also want **product discovery** to be as good as an earlier
  attempt on `new-arc` (multimodal embedding — catalog photos embedded together with product text, so
  search actually understands what's in the photo, not just the text fields), and **lead pipeline / deal
  stage movement** to be reliable (leads should move through stages correctly, not get stuck).
- Overall ask: "AI orchestration jo market mein abhi latest hai" — customer segmentation, product discovery,
  objection handling, and pipeline movement should all be **best-in-class**, not just functional.

## Decisions locked in with the owner

1. **Scope: ground-up redesign** (not incremental patching). Chosen over "incremental consolidation"
   explicitly — owner wants the root cause (competing/overlapping engines) fixed, not more patches on top.
2. **Base branch: `master`** (via `origin/master`), not `new-arc` or `crm-v4` — those two attempts were
   explicitly rejected as unsatisfying, even though `new-arc` has a useful multimodal embedding idea worth
   re-harvesting and `crm-v4` flagged its own Sales Playbook as "needs redesign" in its own notes.
3. **Working branch: `ai-orchestration-v2`**, cut from `origin/master`. All redesign work happens here,
   never directly on `master` or `staging`. (Created via `git checkout -b ai-orchestration-v2 origin/master`.)
4. **This tracking folder** (`ai-orchestration-redesign/` at repo root) exists so that if the current
   agent session runs out of context/tokens, a fresh agent can resume by having this folder pasted into
   context — treat it as the source of truth for where things stand, over any assumption from git history
   alone.

## Scope of the redesign (as of this writing)

1. Chat orchestration — reply quality, objection handling, adapting tone/approach to different customer
   types.
2. Customer segmentation — accurate, grounded classification (not vibes-based).
3. Product discovery — multimodal (photo + text) catalog search, reliably wired into the live chat flow.
4. Lead pipeline / deal-stage movement — deterministic, doesn't get stuck.
5. Settings surface — whatever orchestration knobs exist (playbooks, behavior rules, custom intents, etc.)
   must actually be consumed by the engine, and should stay MCP-editable (this already partly works via
   the connected VentaIQ MCP server — do not regress that surface, fix what feeds it).

## Existing docs worth reading (pre-dating this session)

These live at repo root / nearby and describe past architecture thinking — useful context, may be
partially stale:

- `crm smart rule and optimization/full_picture_architecture.md` — outbound campaign → DAG qualification →
  commerce loop (quotes/orders) lifecycle, plus a "Multi-Deal Pipeline" design for returning customers.
- `crm smart rule and optimization/detailed_report.md` — broader feature roadmap (follow-ups, escalation
  monitoring, multichannel inbox, bot auto-stop/resume, semantic search + goal engine playbook mapping).
- `crm smart rule and optimization/smart_rule_selection.md` — not yet read in this session.
- `crm smart rule and optimization/crm_esclation_fix/` — a whole sub-project (16+ docs) specifically about
  escalation-arbiter bugs (deadlocks, misrouting, retry loops) — read before touching escalation-arbiter.
- `crm v4/` — crm-v4 branch's own notes, including an explicit "Sales Playbook needs redesign" flag.

## Known current-architecture facts gathered so far (pre-deep-dive)

- `backend/src/modules/ai/services/ai-agent.service.ts` is **4583 lines** — the main chat orchestrator,
  clearly overgrown.
- Parallel systems that exist under `backend/src/modules/ai/`:
  - **Goal Engine** (DAG-ish): `services/goal-engine/*` — 25+ files including goal-planner (only 35 lines),
    process-manager, process-evaluator, process-transition, goal-evaluator, canonical-state-builder,
    semantic-memory, template-trigger-resolver, handoff-criteria-judge, lead-process-bootstrap,
    lead-state-reconcile, terminal-process-handoff, etc.
  - **business-rules module**: `backend/src/modules/business-rules/` (separate top-level module, not under ai/)
    — `business-rules.service.ts`, `business-rules-generation.service.ts`.
  - **escalation-arbiter**: `services/escalation-arbiter/*` — escalation-arbiter, deterministic-pre-flags,
    agent-guidance, process-subgraph-builder, state-correction.
  - **objection-intelligence.engine.ts** — unclear yet if actually wired into live flow.
  - **ai-agent-profiles** — `ai-agent-profiles.controller.ts` + `.service.ts`.
  - **ai-rules** — `ai-rules.controller.ts` + `ai-rules.service.ts`.
  - **semantic-memory.service.ts** — under goal-engine.
- Provider layer exists for multiple LLMs: `providers/claude.provider.ts`, `gemini.provider.ts`,
  `openai.provider.ts`, `self-hosted.provider.ts` — which one is actually live for chat replies is TBD.
- `multimodal-embedding.util.ts` already exists in `backend/src/modules/ai/utils/` on master — need to
  verify if it's actually wired into product search or a leftover stub (new-arc commit
  `4d6c7e40 "Embed catalog photos with product text..."` is the reference implementation to compare against).
- Lead stage progression: migration `0061_seed_stage_progression_rules.sql` exists; also
  `process-deadlock-linter.service.ts` and `deadlock-diagnosis.service.ts` suggest known stuck-lead failure
  modes already being fought.
- MCP server (external, already connected, tool prefix `mcp__bc22db48...`, "VentaIQ 360° CRM MCP") exposes:
  `list_ai_agents`, `list_ai_behavior_rules`, `list_custom_intents`, `list_nurture_playbooks`,
  `list_objection_playbooks`, `update_nurture_playbook`, `get_ops_flow_flags`, `update_ops_feature_flags`,
  plus a large general CRM surface (leads, conversations, calls, tasks, ops forms, broadcasts, etc.) —
  full list via that server's `list_capabilities` tool.

## Status

**Research phase — not yet complete.** An Explore-agent deep-dive into the 12 questions below was launched
but the session was interrupted before results came back (twice). Next step for whoever resumes: re-run
that research (see `01-current-architecture-findings.md` for the exact question list to answer, or launch
an Explore agent fresh against it), THEN write `02-plan.md`, THEN get owner sign-off on the plan before
writing any code.

**No code has been changed yet.** No commits on `ai-orchestration-v2` beyond being freshly cut from
`origin/master`.
