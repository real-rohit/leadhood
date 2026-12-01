# Follow-ups, hand-overs and win-back from what is known (chat brain v3, P14)

Everything here is **off** unless `organizations.settings.followupsV3.enabled` is on (web: AI Orchestration →
Follow-ups → "Follow-ups that know the customer"; MCP `update_followup_v3_settings`). Off = today's behaviour.

| Part | Where | What it does |
|---|---|---|
| Lead knowledge | `lead-knowledge.service.ts` | One read of a lead: chat, the org's lead fields, P5 customer file + deal memory, P7 prepared move and follow-up time, real name (never a handle), customer language, slots already answered |
| Drafter | `followup-drafter.core.ts` (pure), `followup-context-drafter.service.ts` | Prompt from the customer file, deal memory, next move, KNOWN list; one call on the brain v3 model (Sonnet 5.5 default, structured output); code checks (`followup-context.util.ts`: asks a known slot, re-asks an ignored question, handle as name, language flip, no real reason, repeat, too long) + P3 gate in enforce; one rewrite with fix notes; a draft that still fails is not sent. Token `FOLLOWUP_CONTEXT_DRAFTER` for brain v3 |
| Worker hooks | `../workers/followups.worker.ts` | Inside the window: drafter replaces the planned / playbook / generic text (polish skipped). Outside: `truthfulTemplates` keeps only templates whose values are true (no stand-in product, no answered question, name = real first name or dropped); none fits → no send. Next ladder step at P7's time when it fits. Approved win-back may reach a lost lead (cold bucket exempt). Every other guard runs as before |
| Promised times, hot leads | `promised-time.util.ts`, `followups-v3-scanner.service.ts` | Every 5 min (never under `DISABLE_BACKGROUND_WORKERS`): "kal 4 baje call", "after Diwali", "Friday ko aaunga" → task for the seller who promised or the lead owner, or a dated AI follow-up; "final rate", "advance", "visit pakka" → alert with the summary (once per lead per 24 h) |
| Hand-over | `../../escalations/handover-context/` | On `assistant.lead_handoff` from the bot / routing: three-line summary + deal memory as an internal note, on the escalation task and in the assignee's notification; holding line in the customer's language 20 s later only if none went out in 24 h, the window is open and nobody on the team replied. AI pause / takeover rules are untouched |
| Lost reasons | `lost-reasons.util.ts`, `lost-reason.service.ts`, `cli/lost-reasons-backfill.ts` | Fixed list (`contracts.ts` `LOST_REASONS`, other + text). Code first, one Haiku call only when unclear; snapshot of prices / wanted item / city; staff confirm or change (never overwritten). Backfill script = dry-run report only |
| Win-back | `winback.util.ts`, `winback.service.ts` | Needs evidence: price below the price at loss by the set percent, a matching product added after the loss (and D2 no longer says not stocked), or an owner-recorded freight change for their city. One open proposal per lead, cooldown, daily cap on proposals and on sends; approve in bulk → a normal follow-up row (`aiRationale` starts with `winback:`) |
| Eval | `eval/` | `followup_v3` reply path for P0's runner (registered in the backend, CLI `eval/run-followup-eval.ts`) |

Tables (migration 0467, RLS): `lead_lost_reasons`, `winback_proposals`, `winback_market_changes`,
`followup_v3_events` (dedupe + what P14 did, with AI cost). REST `api/followups-v3/*`; MCP tools in
`mcp/mcp-followups-v3.tools.ts`; web card + `/dashboard/followups/win-back`; mobile `/win-back`.

Tests: `npx jest src/modules/followups/context-v3` (DB spec needs `FOLLOWUPS_V3_TEST_DATABASE_URL`, local only).
