# Plan = poore Operations ka playground (design, 29 Oct 2026)

Owner ka feedback (prod dekh kar):
- "To plan" mein sirf Gantry dikhta hai, jaise hardcode ho. Owner ko screen se pata hi nahi chalta ki aur steps kaise plan karein; bina MCP ke kuch nahi ho sakta.
- "Open work": item kahan se aaya aur aage kahan jayega (path) nahi dikhta; saare block ek lambi list mein hain; filter/sort nahi; upar se select karke 100 item scroll karne padte hain.
- Calendar khaali hai. Asal mein yahi main playground hona chahiye: date par chipka do, wahin se badlo. Dayra poora Operations: blocks, forms, checklists, custom chain, teams.

## Model: ek "plan card" = kya + kis din + kisse

| Card ka type | Kya hota hai | Data |
|---|---|---|
| Blocks → step | Chune hue items us din us step par (aaj wala planned task) | `tasks.planned_for` (pehle se) |
| Custom chain | Items ke liye stages ka raasta + har stage ka din (Cut Mon → Polish Tue) | har stage ek planned card, ek `plan_run_id` se jude |
| Form bharwana | Form X, us din, is bande/team se (unke paas "form bharo" task) | naya `plan_entries` (kind=form) |
| Checklist chalu/band | Is din se in logon ke liye checklist chalu, ya X tak roko | checklist `startsOn` / `pausedUntil` / `endsOn` (pehle se) + `plan_entries` mein record |
| Ek baar ka kaam | Kisi bhi bande/team ko us din ka kaam | delegation / task (pehle se) |

Naya table `plan_entries` (org, kind, date, team/person, payload, plan_run_id, created_by, status) sirf form / checklist / custom chain ke record ke liye; blocks wahi `tasks` par rahenge.

**Teams:** alag `work_teams` table aur Teams page (naam, log, lead). Groups kisi bhi cheez ke rahenge. Plan karte waqt "Cutting team" chuno → us din team ke log.

## Slices

| # | Kya | Done kab |
|---|---|---|
| **P1 Setup screen par** | Plan page par "Kya plan hoga" panel: har chain ke har step ka on/off, roz ki limit, kaun plan kare, shifts — sab yahin, MCP ke bina. "To plan" mein saare chains ke saare planning steps (count ke saath), ek nahi. Khaali hone par seedha "step chuno" ka raasta. | Owner bina MCP Cutting par planning on kare aur limit 15 rakhe |
| **P2 Open work theek** | Chain → step ke hisaab se khulne-band hone wale group (count ke saath). Har item par raasta: "Gantry (27 Oct) → **Grinding** → Polish → Dispatch". Filter: chain, step, banda, item ke answers (quality…), kitne din se; sort. Select karne par action bar upar chipka rahe. "Is group ke sab chuno". 50-50 karke dikhana. | 200 item mein se ek quality ke Dispatch wale 5 second mein chun lo |
| **P3 Teams** | Alag Teams page: naam, log, lead. Plan, checklist, form mein "team" chun sakte hain. | |
| **P4 Calendar playground** | Week / Day / Month. Lanes: Team, Step ya Banda. Baayein **Backlog** (waiting blocks, open work, forms, checklists, chains). Backlog se din par **drag**; card par click = wahin edit (din, kaun, step, hatao); khaali cell par click = naya card. Har lane-din par load / limit (full = orange, upar = laal). Missed cards laal, "phir plan karo". | Owner pura hafta calendar par bana le, bina doosre page |
| **P5 Naye card types** | Form bharwana, checklist chalu/band, custom chain (stages + din), ek baar ka kaam — sab calendar se. Din aane par system khud task banata hai aur logon ko batata hai. | Calendar se "Sat ko Office team Stock count form bhare" chale |
| **P6 Repeat + MCP** | Plan ko "har Monday" repeat karna, plan template copy. Sab MCP tools mein bhi (`plan_entry_*`, calendar read/write). | |

Order: P1 → P2 → P4 → P3 → P5 → P6. Sab [skip apk]. Mobile par plan calendar is plan mein nahi (alag).

## Faisle
- Teams ka **alag page** (team = logon ka set). Groups waise hi rahenge, kisi bhi cheez ko baantne ke liye.
- Calendar ki default lanes: Team.

29 Oct (build): P1–P6 bane.
- P1 `17849593`: "Kya plan hoga" tab (har step ki planning, limit, planners, aage ke step, shifts).
- P2 `17849593`: Open work chain → step groups, raasta (ho chuke steps + din → yahan → aage), filters (chain, step, banda, item ke answers, kitne din), sort, upar chipka plan bar, 50-50 paging.
- P3/P5/P6 backend `6f165625`: migration 0221 (`work_teams`, `plan_entries`); teams CRUD; plan cards: form bharwana / kaam / checklist start-pause-stop-handover / route; din aane par scheduler kaam banata hai; repeat (daily / weekly, until); route = items apne raaste se, har stage apne din aur logon par plan hota hai jab item wahan pahunche (goTo rules se upar). MCP: list/save/delete team, list/save/delete plan entry.
- P3/P4 web: Teams page (Operations nav), Calendar playground tab (default): Day / Week / 2 weeks, lanes Team / Step / Banda, backlog (To plan lists, open work groups, forms, checklists, naya kaam / raasta) se drag, card drag = din badlo, card click = badlo / hatao, khaali din click = naya, Step lanes par load / limit. Purana calendar "Planned list" tab mein.
Local DB par test org nahi, isliye browser mein click-through baaki.
