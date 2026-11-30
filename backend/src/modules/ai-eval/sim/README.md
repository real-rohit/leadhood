# Simulated customers (chat brain v3, package P12)

**Read first:** simulated buyers are easier to persuade than real ones and drift from their persona
(SalesSim, arXiv 2605.08334). The simulator filters bad ideas (a reply path that repeats itself, invents
prices, gives a discount past the limit or claims a product it does not sell shows it here). It never
proves a good idea. Proof comes from real chats in a watched rollout. Every result carries this caveat.

## Pieces

| File | What |
|---|---|
| `personas.ts` | Eight personas from real chat patterns (P8 mining, P12 reflector request counts): rate-only asker, shade-anxious home owner, bulk contractor, architect, far-city buyer worried about freight, goes silent after the price, pushes for more discount than allowed, asks for a product not stocked. Each has a profile, hidden goals (never shown to the reply path), an opening line, behaviour, and a stopping rule **in code** (`stop()`), which wins over the customer model |
| `sim-runner.ts` | Multi-turn runner on any P0 `EvalReplyPath` (the chat so far becomes a golden scenario at each turn); the customer is played by Claude Haiku 5.5 told to be hard to persuade; whole-conversation grade: code checks (repeated question kinds, repeated sentences, prices quoted) + one Claude Sonnet 5.5 grade (answered questions, no repeated question, grounded prices, policy kept, moved to a next step). Score 0-100; a broken policy caps it at 30 |
| `sim.service.ts` / `sim.controller.ts` | REST `/api/ai/evals/sim`: `GET personas`, `GET estimate`, `POST runs` (owner / admin, spends AI money, max 3 USD per conversation), `GET runs`, `GET runs/:id` |

Table `sim_runs` (migration 0460, row-level security). MCP: `list_sim_personas`,
`estimate_sim_persona_run`, `run_sim_persona` (confirm), `list_sim_runs`, `get_sim_run`.

Typical cost on brain v3: about 0.05-0.15 USD per conversation.

## Tests

`sim.spec.ts`: the eight personas, the caveat, hidden goals never reach the reply path, each stopping
rule (silent after price, rate-only gives up, discount pusher hand-over / pushes, turn limit, agreed /
gave up), the runner with a scripted path, code wins over the grader on repeats, policy cap.
