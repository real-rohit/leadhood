# Operations dynamic banana: plan (29 Oct 2026)

Research: [operations-dynamic-research.md](operations-dynamic-research.md).

**Goal.** Koi bhi owner (stone, garment, furniture, kuch bhi) apni chain aur forms se Operations chalaye, aur apni zaroorat ka dashboard bana sake. Code mein kisi ek business ka field naam ya shabd nahi hoga. Jo kaam owner har dashboard mein khud likh raha hai (category, SOP, kya bolna hai, missing, setup health), wo product mein owner ki setting ban jayega.

## Niyam (har slice par)
- **Koi industry shabd code mein nahi.** Field naam chain ki setting se aayenge (`subjectKeyField`, `infoFields`, `subjectLabel`), text i18n se aayega aur "item" ka label chain se.
- **Stone eXpert ka aaj ka kaam na toote.** Har nayi setting ka default wahi rahe jo aaj dikh raha hai. Iske liye migration ya backfill se Stone eXpert ki chain mein aaj ke field bhar do.
- **Har feature ka MCP tool** banega, read wale tool `readOnlyHint` ke saath, taaki dashboards aur owner ka Claude use kar sake.
- **AI token nahi.** Message aur formula sab template se. AI chahiye to pehle poochhna.
- Lean testing: `tsc`, existing smoke ek baar, backend boot. Ranveer prod par test karte hain. Commits `[skip apk]`, APK sirf end mein, build number bump karke.
- Har slice ek commit. Migrations additive (`IF NOT EXISTS`, nullable/default).

## Hissa A: hardcode hatana (pehle, kyunki baaki sab isi par khada hai)

| Slice | Kya | Files | Done kab |
|---|---|---|---|
| **A1** Item facts generic | FMS search, board, planning aur journey item ke facts chain ke `subjectKeyField` + `infoFields` se padhein. `BlockInfo` (quality/marka/gaadi…) ki jagah `{key,label,value}[]` ho. SQL `LIKE '%"block_number"%'` ki jagah har chain ke start form + step forms par `subjectKeyField` ho. | `task-engine-fms-search.service.ts`, `task-engine-board.service.ts:439`, `task-engine.service.ts:3539`, `item-progress.util.ts`, MCP `search_blocks`/`get_block_journey` | Ek test chain ("Order", key `order_no`) mein search, board aur journey chalein. Stone eXpert ka screen same dikhe. |
| **A2** Baaki `block_number` uses | ~20 backend files mein check karna (planning, help-slip, overview, health, work, golive, slip-guard, escalation, forms `block_number_1`). Har jagah `subjectKeyField`. `metadata.blockNumber` data key wahi rahegi (sirf naam), uska comment likh do. | list research doc §2 mein | `grep block_number` sirf seed, migration aur ek documented fallback mein bache |
| **A3** Infofields backfill | Stone eXpert Production chain ke `infoFields` mein wo saare fields daalo jo aaj hardcode se dikhte hain (quality, marka, mines, weight, arrival, gaadi, factory, size). Size ke liye "joda hua field" (L×H×W) ki setting ho. | migration/one-off SQL (prod par sirf query dikhakar, haan milne par) | Prod par A1 ke baad bhi wahi info dikhe |
| **A4** UI text aur app | Web aur app ke text mein "block" ki jagah chain ka `subjectLabel` aaye. Search ka hint `infoFields` ke labels se bane. "FMS" ki jagah owner ka naam (setting, default "FMS"). App: `te_models.dart`, `journey_screen.dart`, `fms_search_view.dart` generic list dikhayein. | `messages.ts`, `te_i18n.dart`, mobile task_engine | Test chain mein kahin "block/marka/gaadi" na dikhe |
| **A5** Test accounts | Team member par "Test account" switch (`/tester/i` ki jagah). Test account scoreboard, search, people counts aur dashboards ke tools se bahar rahe. | users/org member profile, fms-search, board, scoreboard | Tester1 ko switch on karo → kahin nahi gina jaye |
| **A6** Default text | Hold reason "(resin, blade…)" ki jagah generic default. Seed sirf "example chain" ho. | `hold.util.ts`, seed | — |

## Hissa B: owner ki manager layer (jo dashboards khud bana rahe hain)

| Slice | Kya | Done kab |
|---|---|---|
| **B1** Groupings (category rule) | Owner chain par "grouping" banaye: kisi bhi answer (jaise quality) se value → group ka map, ya "jo bacha wo X". Board, Planning aur Ek nazar par grouping ka filter aur stage × group table ho. MCP: `list/save_item_groupings`, aur board/journey ke output mein `group`. | Alaska/Italian/Egyptian/Indian rule dashboard ke bina chale |
| **B2** Step SOP | Step par "Kya karna hai", "Kaise karna hai" (steps) aur "Kab tak" ka text. Worker ke task card / step screen par dikhe, owner ke board drawer mein bhi. "Agla stage" routing se apne aap. | Control Room ka SOP tab product mein |
| **B3** "Kya bolna hai" | Person aur step drawer mein message template (late list, aaj ki deadline, target). Owner template aur target ka formula set kare (default: late ÷ 4, kam se kam 3). Copy button, aur jahan number ho wahan WhatsApp notifier se bhejna (template, AI nahi). | Ek nazar → bande par tap → message copy/bhejo |
| **B4** Missing info + formula | Playground mein owner field ka **andaza formula** daale (existing formula engine `ops-formula.ts` se, jaise weight = gaadi_weight × size ÷ sum(size)). Bande-wise list + B3 wala message. Andaza "andaza" label ke saath dikhe, kabhi apne aap save na ho. | Data Missing tab product mein |
| **B5** Setup health owner ko dikhe | Chain health mein naye checks: step par sirf test account, WhatsApp number nahi, "anyone" sharing wale step late, late ladder mein naam nahi, chain infoFields mein jo start-form field nahi. Ek nazar aur Tasks par "N setup problem" ka banner, ek tap mein fix (`replay_slips` wagaira). | 27 missed slips owner ko bina MCP dikhein |
| **B6** Dashboard data tool | Read-only MCP `query_ops_answers`: form(s), filter, group by, count/sum/avg, date range, item key se join. Iska fayda: dashboards ko 100-100 rows ke 10 pages nahi jodne padenge, aur form/chain id se pakdenge (naam ka regex nahi). Dashboard bridge ke docs mein ye tool sabse upar. | Factory Control Room jaisa dashboard isse aadhe code mein bane |

## Hissa C: Planning poori karna

Prod ka haal: 199 waiting, 0 planned, daily limit aur shifts kahin nahi. Capacity/line plan (`task-engine-capacity-queue-plan.md` Q1–Q6) sir ke D1–D7 par ruka hai.

| Slice | Kya | Shart |
|---|---|---|
| **C0** Sir se D1–D7 + 2 naye sawaal | (a) Gantry par planning chahiye ya sirf decision? (b) Planned kaam worker ke phone par alag dikhe? | Sabse pehle |
| **C1** Capacity + line | Q1–Q6 jaisa plan hai: step par daily limit, extra items "line" mein (late nahi gine jayenge), har subah release. | D1–D7 ke baad |
| **C2** Bulk plan | Suggested next step wale sab ek saath "auto plan" ho daily limit ke hisaab se din bharkar. Preview ke baad haan. | C1 |
| **C3** Decision aur planning ek | Jahan step "decide" hai wahan planning ka screen hi decision le (agla step + din + kaun), do jagah nahi. | sir ka jawab (a) |
| **C4** Planned dikhe | Worker card par "aaj ke liye planned" aur Ek nazar par plan vs actual. Missed ho to "phir plan karo". | — |

## Hissa D: baaki adhoore kaam (chhote, alag se)
- Forms offline/draft (build 58) ka haath se test.
- Missing-info migration 0184/0201 prod par chali ya nahi, check karna.
- Costing B1–B5 prod par lana (alag plan `ops-costing`, migration clash dhyan se).
- Mobile mein group filter.

## Safe rollout (29 Oct, Ranveer ke saath tay)
- **Language:** system ke shabd i18n mein fixed rahenge (teeno bhasha). Sirf business ke naam (`{item}`, `{process}`, field labels) owner set karega.
- **Andar ki keys fixed:** task status, ids, `metadata.blockNumber`, form field `key`. System kabhi naam se nahi chalega. Data ki koi migration nahi.
- **A3 pehle, phir A1.** Stone eXpert ki chain ke `infoFields` pehle bhare jayenge (prod change aapko dikhakar), tab code badlega.
- **Fallback:** jis chain ke `infoFields` khaali hain, uske liye purana tareeka chalta rahe. Koi screen kabhi khaali na ho.

## Order
A3 (prod, approval ke saath) → A1 (fallback ke saath) → A2 → A4 → A5 → A6 → B5 → B1 → B2 → B3 → B4 → B6 → (C0 ke jawab aane par) C1 → C2 → C3 → C4. Sab ke baad ek APK.

A pehle kyunki B ke saare features chain ki setting par khade hain. B5 B mein pehle kyunki chhota hai aur 27 missed slips aaj hi dikhne chahiye. C0 ka message abhi bhej sakte hain taaki jawab A/B ke dauraan aa jaye.

## Sir se sawaal (ek message mein)
1. **Planning**: Gantry par planning chahiye ya sirf "aage kahan" ka faisla? Kis step par roz kitne block (daily limit)? Purane backlog ke 199 block late gine jayein ya line mein? (D1–D7)
2. **Category**: sirf quality se, ya kisi bhi answer se group banana chahenge?
3. **Message**: "kya bolna hai" sirf copy ho, ya app se WhatsApp par seedha bhi jaaye?
4. **Naam**: doosre owners ke liye "FMS" ki jagah kya likhein ("Process", "Kaam ki chain"…)? Stone eXpert par "FMS" hi rahega.

## Progress
_(har slice ke baad ek line)_
- 29 Oct: A3 ki zaroorat nahi padi. Production chain ke `infoFields` worker card par bhi dikhte hain, isliye prod setup nahi chheda. **A1 (backend, not committed):** FMS search aur journey ab har chain ke `subjectKeyField` se item pehchante hain (pehle sirf `block_number`), aur chain ke `infoFields` ko start form ke labels ke saath `details` mein dete hain. Search in answers par bhi milti hai. Purane named fields (quality, marka, gaadi…) waise hi aate hain, isliye web/app par koi badlav nahi. Screens `details` A4 mein padhenge, aur purane fields tab hatenge. `tsc` saaf hai (sirf pehle se maujood nodemailer/cheerio errors). Local DB mein koi chain nahi hai, isliye run karke test nahi hua.
- 29 Oct: **A2:** backend mein fixed stone keys sirf 3 jagah bachi thi. Journey ki quality/marka aur go-live ki quality ab chain ke pehle/doosre info sawaal se aati hain (`nthInfoAnswer`). Jis chain mein info sawaal nahi hain, wahan purane naam chalte rahenge. Stone eXpert ke order (block_quality, marka…) se result same hai. Journey ka `factory_name` note A4 tak rahega. Baaki `block_number` uses `metadata.blockNumber` data key hain, jo theek hain.
- 29 Oct: **A4:** journey API mein `facts` (start form ke labels ke saath info answers) aur `subjectLabel` aate hain. Search ke saath `hint` aata hai (chain ka item naam + pehle 3 info sawaal). Web aur app ka journey subtitle owner ke pehle do answers dikhata hai. App ka info card owner ki list dikhata hai, saath mein size/gaadi/kisne bhara (jo info sawaal mein nahi hain). Search box ka hint aur "nahi mila" text chain ke naam se bante hain. Purana app aur purana server dono chalte hain (fallback). **Baaki:** size (L×H×W) jaisa "joda hua" field owner set kar sake, tab `_extras` aur purane named fields hat sakte hain.
- 29 Oct: **A5:** Rules settings mein "Test accounts" (`roles.testUserIds`, migration nahi, settings JSON mein). Search, journey ke holder aur "kisne bhara" isi list se test accounts hatate hain. Jab tak owner ne kabhi set nahi kiya (`null`), purana "tester" naam wala niyam chalta hai, isliye Stone eXpert par Tester1 abhi bhi chhupa rahega. Owner list save kare, uske baad sirf list chalegi. MCP `update_task_engine_settings` mein bhi. **Baaki:** board ke people counts aur scoreboard mein test accounts abhi bhi gine jaate hain.
- 29 Oct: **A6:** default hold reason "Material not available". Jin orgs ne apni list save ki hai, unka text nahi badla. **B5:** chain health mein naye checks: step par sirf test account, WhatsApp number nahi, "anyone" step par 5+ late, late ladder level jisme koi naam nahi. FMS menu badge ab warnings bhi ginta hai (27 missed slips dikhenge). **B1:** owner groupings `itemGroupings` (Task Engine settings, migration nahi): chain + sawaal + groups (shabd jo answer mein ho) + "baaki sab". Board ke har card par `groups`, web board par grouping chips se filter. Set karna abhi MCP (`update_task_engine_settings`) se hota hai. Web par settings editor nahi bana. Split hue tukde (bina apni start entry ke) "—" mein dikhenge.
- 29 Oct: **B2:** step par `instructions` ("kaise karna hai") pehle se tha, aur app ke work card par dikhta tha. Ab web ke task drawer mein bhi dikhega. Stone eXpert ke Production steps mein instructions khaali hain. Control Room ka SOP text owner (ya Claude, MCP `update_process_step`) bhar sakta hai. Ye prod write hai, poochh kar karna.
- 29 Oct: **B3:** person drawer mein "Inko kya bolna hai" box: late aur aaj ke kaam ki list, aur target = max(targetMin, late ÷ targetDivisor). Owner ka template `talkMessage` settings mein hai (MCP se set hota hai), warna built-in text. Copy button, aur "Late reminder bhejo" pehle se bane `follow-up/remind` se (WhatsApp cap ke saath, AI nahi). Step-wise message (stage drawer) abhi nahi bana.
- 29 Oct: **B4:** `missingEstimates` settings mein (formId + sawaal + formula, form ke formula language mein, subform lists `sum()` ke liye). Missing list mein khaali sawaal ke aage "andaza X" dikhta hai (web owner view, worker ka "mere missing", MCP `get_missing_info`). Kabhi save nahi hota. **Seema:** formula usi entry ke answers aur uski subform lists padhta hai. Doosri entry (jaise gaadi ki arrival entry) se block ka weight abhi nahi nikal sakta. Iske liye "linked entry" ka ref chahiye.
- 29 Oct: **B6:** MCP `query_ops_answers` (read only, isliye dashboards bhi use kar sakte hain): ek form ke answers par filter (eq/ne/contains/empty/not_empty/gt/lt), group by (answer, @day, @month, @by), count/sum/avg/min/max, date range, `rowsOf` (subform ki har row gino). 20,000 entries tak padhta hai. Dashboards ko ab 100-100 rows ke pages jodne ki zaroorat nahi.
- 29 Oct: **C:** C4 pehle se bana hai: worker card par "Planned for…" (`PlannedLine`), aur PlanCalendar mein missed list. C1–C3 (daily limit, line, bulk plan, decision + planning ek) sir ke D1–D7 jawab ke bina nahi bane. Sawaal upar "Sir se sawaal" mein hain. **D:** missing-info migrations 0184/0201 prod par chal chuki hain (`get_missing_info` mein per-question rules aa rahe hain). Forms offline/draft ka haath se test, costing prod par, aur mobile group filter baaki hain. Inke liye owner/Ranveer ka test ya alag plan chahiye.

## 29 Oct: owner ka faisla (Planning poori dynamic)

Ranveer: planning kisi ek step (Gantry) ke liye nahi, **poori dynamic** ho. Kisi bhi stage se aage plan: kahan bhejna hai (agla step), kya, kis din, kisse, kab. Owner ya to screen par setting kare ya MCP se Claude se karwaye. Bahut saare items ek saath line se katwana. Owner sab set kare, badle aur track kare. Marble ke liye kuch hardcode nahi.

Jo pehle se hai: har step par planning setting (`process_steps.planning`: on, mode, planners, options, pickPerson, shifts, remindAfterDays), `daily_limit` (sirf move par check), MCP `plan_items` / `unplan_task` / `replan_task` / `take_open_into_planning` / `get_plan_calendar`, web To plan + Plan calendar.

Gaps → naye slices:
- **C1 Kisi bhi step se plan:** owner har step par planning on kare (chain editor + MCP), aur chalu kaam (open task) ko kisi bhi step se "plan mein lo". Plan page par sab planning steps, filter grouping / item fields se.
- **C2 Capacity + line:** step ki roz limit (aur shift-wise) plan karte waqt bhi gine; limit se upar wale line mein, late nahi gine jaayein, har din ke hisaab se aage khiskein. Owner limit/line on-off badle.
- **C3 Bulk / auto plan:** select ya filter se bahut items → agla step + din se shuru + kaun; system limit ke hisaab se din bhar de. Preview, phir haan. Web aur MCP dono (`plan_items` mein auto-fill / preview).
- **C4 Track:** calendar mein step × din load vs limit, plan vs actual, missed → phir plan. (Worker card par Planned pehle se hai.)
- **C5 Decision + plan ek:** jahan step "decide" hai, plan screen hi decision le.
Default sab off; Stone eXpert ka Gantry wala flow waisa hi rahe.

29 Oct (build): C1–C4 bane. `plan_items` mein `spread` (roz ki limit se din bharo, working days) + `dryRun` preview; naya `plan-open` / MCP `plan_open_tasks` kisi bhi step ke shuru na hue kaam ko din + kaun deta hai (unplan wapas open list mein); Plan page par "Chalu kaam" tab; calendar mein step × din load vs limit. C5: To-plan screen pehle se agla step + din + kaun ek jagah leta hai. Local DB par chains nahi, isliye haath se test baaki.
