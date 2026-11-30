# CRM Evolution Roadmap

**Constraint (all phases):** Business-agnostic. No industry-specific hardcoding. Owners configure segments, copy, and strategies.

| Phase | File | Status | One-liner |
|-------|------|--------|-----------|
| **1** | [phase1_nurture_foundation_plan.md](./phase1_nurture_foundation_plan.md) | **1A + 1B implemented** | Tags + NFD + playbooks + 24h session keeper + Evolution bridge |
| **2** | [phase2_ai_selling_plan.md](./phase2_ai_selling_plan.md) | In progress / staging | AI closes soft path after qualify (not only handoff) |
| **3** | [phase3_human_collab_plan.md](./phase3_human_collab_plan.md) | **Complete** (3N+3A+3B; enable backfill in staging) | 3N open-lead NFD/chain/safety-net recovery + 3A real collab (chat/card + note) + 3B queue |
| **4** | [phase4_ai_bos_plan.md](./phase4_ai_bos_plan.md) | Exploratory | AI Business OS — org-wide scheduler / dynamic ownership (`vision_doc.md`) |

Also: [vision_doc.md](./vision_doc.md) — long-range architecture exploration (feeds Phase 4).

## Order

```
Phase 1 (warm + understood)
    → Phase 2 (AI sells on soft path)
    → Phase 3N (open-lead follow-up recovery: NFD + chain + backfill)  // parallel / first with 3A
    → Phase 3A (real collab: assist + note + triage; keep chat/card UX)
    → Phase 3B (My work queue + owner quantity)
    → Phase 4 (org-wide OS) optional / exploratory
```

Do not mix Phase 4 into 1–3. Phase 3A/3N must not wait on Phase 4. Prefer **3N P0 before large backfill**. Phase 1 may be sliced as **1A** (tags + NFD + session keeper) and **1B** (playbooks + Evolution bridge) if needed.
