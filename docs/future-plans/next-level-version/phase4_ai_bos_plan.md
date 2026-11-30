# Phase 4 — AI Business Operating System (AI-BOS)

**Status:** Exploratory — do **not** implement until Phases 1–3 are stable  
**Depends on:** Phase 1 nurture; Phase 2 closing runtime; Phase 3 real collab (assist + note + triage; ideally 3B queue)  
**Source vision:** [vision_doc.md](./vision_doc.md)  
**Constraint:** Deterministic business runtime owns state; AI never owns pipeline / permissions / rules.

Related: [ROADMAP.md](./ROADMAP.md) · [phase3_human_collab_plan.md](./phase3_human_collab_plan.md)

---

## Boundary vs Phase 3 (read this)

| | Phase 3 | Phase 4 |
|--|---------|---------|
| Scope | **Sales lead** runtime — chat + Action Card collab | **Org-wide** coordination OS |
| Collab | Human assists on allowlisted pauses; **note → AI**; same chat/modal | Dynamic ownership engine (AI \| human \| automation) per goal/entity |
| UX | Keep today’s chat + Action Card | Inbox may become universal work queue (not only customer messages) |
| Entities | Leads / conversations / sales tasks | Lead + employee task + shipment + ticket + … |
| Status | Build after Phase 2 | Analyze first; build only when 1–3 stable |

Phase 3 is **not** a watered-down Phase 4. Phase 4 does **not** redo “add note on Action Card” — that is Phase 3A.

---

## Problem

Even after Phase 3, CRM is still mostly **sales software humans operate**.  
Vision: CRM coordinates humans, AI agents, and automations like an **OS scheduler** across the business — not only WhatsApp lead close.

---

## Goal (from vision)

Invert ownership:

```
Human → CRM    becomes    CRM → Human / AI / automation
```

- **Business Runtime Engine** (deterministic): goals, state, scheduling, transitions.  
- **AI Intelligence Layer:** write, summarize, explain, negotiate language — **not** authoritative state.  
- **Task Orchestrator:** runtime → assignable work (`AI` \| `human` \| `automation`).  
- **Communication Layer:** WhatsApp / chat / voice primary; dashboards secondary.  
- Optional: **AI Secretary** (employee briefings), **Chief of Staff** (org bottlenecks).

---

## What this phase would explore (not commit)

1. Can Goal Engine become **entity-agnostic** (lead, employee task, shipment, ticket)?  
2. **Dynamic ownership** per goal (AI vs human vs API) as a first-class platform — beyond Phase 3’s three sales modes.  
3. Inbox as **universal work queue** (not only customer messages).  
4. Human escalation → general human assignment across departments.  
5. Incremental migration without rewrite; backward compatible with Phases 1–3 lead runtime.  
6. How Phase 3 Action Card + note bridge generalize to non-chat work items.

Deliverables when started: feasibility analysis, risks, migration phases — see `vision_doc.md` “Required Analysis” / “Deliverables”. **Analyze before building.**

---

## Explicitly not now

- Do **not** fold Secretary / multi-agent / org scheduler into Phase 1–3.  
- Do **not** replace Phase 1 channel/playbook work or Phase 3 Action Card UX with BOS abstractions mid-flight.  
- Do **not** let LLM decide stages, ownership, or permissions.  
- Do **not** block Phase 3 on Phase 4 designs (“wait for dynamic ownership”).

---

## Success checks (when Phase 4 is real)

- [ ] Feasibility doc completed against current Goal Engine.  
- [ ] Pilot: one **non-conversation** goal type scheduled end-to-end.  
- [ ] AI still cannot mutate business state except via deterministic actions.  
- [ ] Backward compatible with Phases 1–3 lead runtime (closing modes, Action Card note bridge, nurture).  
- [ ] Clear migration path from Phase 3 sales modes → platform ownership strategies.
