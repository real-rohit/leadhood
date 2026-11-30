# Operations — kitna dynamic hai, aur kya adhoora hai (research, 29 Oct 2026)

Sirf research. Abhi koi code nahi badla. Iske baad plan banega.

## 1. Owner ke dashboards se kya pata chala

Stone eXpert org mein 48 custom dashboards hain, sab Ankit sir ne Claude se banaye. Factory/operations ke ~12 hain. Factory Control Room ka poora code padha. Baaki dashboards ki description padhi, unka HTML abhi nahi padha.

Owner har dashboard mein ye cheezein **khud code mein likh rahe hain**, kyunki product nahi deta:

| Dashboard mein hardcoded | Iska matlab product mein kya missing hai |
|---|---|
| Quality → Category rule (`alaska\|cappuccino… → Alaska Granite`) | Owner ka banaya **category / grouping rule** jo kisi bhi answer se bane |
| Har stage ka SOP (kya, kaise, agla stage) | Step par **"kaise karna hai" instructions** ki jagah |
| WhatsApp message + copy, target = late ÷ 4 | **"Kya bolna hai"**: message aur target ka template |
| Data Missing + weight formula (gaadi weight × size ÷ total size) | Missing info mein **owner ka formula / andaza** aur bande-wise list |
| `TEST_NAMES=['tester1','test']` | **Test account ko ginti se hatane ki setting** |
| Tester1 laga hai, WhatsApp nahi, ladder khaali, "anyone" sharing late | **Setup health** jo owner ko dikhe (chain health mein sirf slip/step wale checks hain) |
| `/arrival/i` naam se form dhundna, `/production/i` se chain | Dashboard ke liye **form/chain ko naam se nahi, setting se pakadna** |
| 100-100 rows ke 10 pages khud jodna | **Form answers par query/aggregate** tool (filter, group by, sum) |

Dashboard bridge sirf **read-only** hai (`mcp-dashboard-bridge.controller.ts`). Isliye "Meeting & Sudhar" jaisa commitment save ya "Data Missing" mein seedha bharna dashboard nahi kar sakta. Wo bas form khol deta hai (`V.open('form')`). Ye sahi hai, par jo kaam owner baar-baar dashboard mein banata hai, wo product mein hona chahiye.

## 2. Code mein ek hi business ke liye hardcode (stone / block)

Chain mein dynamic settings **pehle se hain**: `subjectKeyField`, `subjectLabel` ("Block"/"Order"), `infoFields` (`schema/task_engine.ts:141-147`). Lekin kai jagah code inhe use nahi karta aur stone ke field naam seedhe padhta hai:

| Jagah | Hardcode | Asar |
|---|---|---|
| `task-engine-fms-search.service.ts:20-110` | `block_number`, `block_quality`, `marka`, `marka_no`, `gaadi_no`, `mines_number`, `factory_name`, `weight`, `length/height/width`, `block_arrival_date`, `gadi_kab_aayi`; SQL `LIKE '%"block_number"%'` | Doosre business ka search **khaali** aayega. Chain ke `subjectKeyField` / `infoFields` use hone chahiye |
| `task-engine-board.service.ts:439` | `block_quality`, `marka` | Board par quality/marka sirf stone ke field naam se |
| `task-engine.service.ts:3539` | `block_quality ?? quality` | Planning/list ki quality |
| `task-engine.service.ts:1499` | Comment "Tenex/Vacuum on parent block". Logic generic hai (parent lineage) | Theek hai, sirf naam |
| `task-engine-group-overview.service.ts:35,337` | `metadata->>'blockNumber'` | Item number ka naam "block" se bandha hai (data key, chal jayega) |
| `utils/hold.util.ts:79` | Default reason "Material not available (resin, blade…)" | Default text stone wala hai, owner badal sakta hai |
| `fms-search.service.ts` `isTester` | `/tester/i` naam se | Test account naam se pehchana jata hai, setting se nahi |
| Mobile `te_models.dart` 862-1038, `journey_screen.dart:370-393`, `fms_search_view.dart` | `marka`, `gaadi`, `weight`, `mines` fixed fields | App mein bhi wahi stone fields |
| i18n `messages.ts:2253-2274, 2347-2359` | "Block no, quality, marka, gaadi", "Is number ka koi block nahi mila", `journey.info.gaadi`, "Factory" | UI text "block" bolta hai, chain ka `subjectLabel` nahi |
| `forms.service.ts:2333` | `block_number_1` (repeat slot) | Form lookup ka example/logic |
| "FMS" shabd | Har jagah | Ankit sir ka shabd. Doosre owner ke liye "Process"/chain ka naam hona chahiye |

`block_number` ka use backend mein ~20 files mein hai (planning, board, help-slip, overview, health, work, golive, slip-guard, escalation, MCP, item-progress, forms). Sab check karne honge ki wo `subjectKeyField` se padh rahe hain ya fixed key se.

**Seed** (`seeds/production-template.seed.ts`, 62 hits) stone ka hai. Seed hona theek hai, bas wo default nahi lagna chahiye.

## 3. Adhoora / kaam nahi aa raha

### Planning: sabse bada adhoora kaam
Prod par aaj (29 Oct):
- Planning sirf **Gantry** par on hai. **199 block waiting**, sabse purana 15 din.
- 15 Oct–5 Nov ke calendar mein **0 block planned**. Planning kabhi use hi nahi hui.
- Kisi agle step par **daily limit nahi**, **shifts nahi**.
- 198 par suggestion "Vacuum" hai. Matlab sab ek hi tarah ke hain, phir bhi owner ko ek-ek karke plan karna padta hai.
- P1–P5 (plan vs actual, filters, urgent, group by answer, expected finish) **prod par hai**, phir bhi use zero hai.
- Capacity/line plan (Q1–Q6) **bana hi nahi**, sir ke D1–D7 jawab ka intezaar hai. Isi wajah se backlog ke saare block "late" dikhte hain, aur Control Room mein sabse bada alert yahi hai.

Kyun use nahi ho rahi (andaza, sir se poochhna hai):
1. 199 ka backlog. Pehle "line" ya bulk mein plan karna chahiye. Select-all hai, par bina daily limit ke din bharne ka matlab nahi.
2. Gantry par Ganesh ji asal mein *faisla* karte hain (Vacuum/Dressing/Cutting), aur wo "decide" se ho raha hai. Planning aur decision ek doosre se takra rahe hain.
3. Planned kaam worker ke phone par alag se nahi dikhta. Control Room mein planned ka koi number nahi.

### Chain health: slips jo kisi block tak nahi pahunchi (pichhle 14 din)
Vacuum 12, Fiber 8, Cutting 4, Dispatch 2, Challan 1. **Kul 27 form entries ne koi block aage nahi badhaya.** `replay_slips` fix hai, par owner ko kahin dikhta nahi. Ye wahi kami hai jo missing-info mein thi: problem system ko pata hai, owner tak nahi pahunchti.

### Missing-info jaisa pattern aur kahan hai
Missing-info mein owner ko ek-ek form select karna padta tha. Playground se ye theek hua. Yahi pattern aur jagah dikhta hai:
- **Chain health**: owner ko khud MCP / settings mein jaana padta hai. Ek nazar ya Tasks par alert nahi aata.
- **Test accounts**: har dashboard `tester1` khud hatata hai.
- **infoFields**: Prod par size (length/height/width) Block Form mein hai, par chain ke infoFields mein nahi (23 Oct ka note). Dashboard ko khud padhna pada.
- **Dashboard → form**: missing entry bharne ke liye har dashboard apna list + message + formula banata hai.

### Plan docs mein baaki kaam
- Capacity / line (Q1–Q6): not built, sir ke D1–D7 baaki.
- Phase 2 S7 (Kaam pakdo, group setup, Material dhundo): plan only.
- Groups: mobile mein group filter "later".
- Forms offline/draft (build 58): pushed, haath se test nahi hua.
- Missing-info migration 0184/0201: test status pakka nahi.
- Costing B1–B5: sirf local DB par, prod par nahi. Owner "Block Costing" dashboard khud chala rahe hain.

## 4. Short mein
- **Engine dynamic hai**: chains, steps, forms, groups, rules, hold reasons, labels. Sab owner set karta hai.
- **Read/report layer abhi stone ki hai**: search, board info, journey info, app ke fields aur text `block_*` / `marka` / `gaadi` padhte hain, chain ke `subjectKeyField` / `infoFields` / `subjectLabel` nahi.
- **Owner ki manager layer missing hai**: category rule, SOP, "kya bolna hai", missing + formula, setup health, query tool. Isliye har dashboard ye khud dobara banata hai.
- **Planning adhoori hai**: live hai par 0 use. Capacity/line ke bina backlog wale factory mein kaam nahi aati.

## 5. Plan se pehle sir se poochhna
1. Planning: Gantry par planning chahiye ya sirf decision? Daily limit kis step par, kitni (D1–D7)?
2. Category: sirf quality se, ya owner kisi bhi answer se group banaye?
3. "Kya bolna hai" message: sirf copy, ya WhatsApp par seedha bhejna bhi (AI token nahi, template se)?
4. Doosre owner ke liye "FMS" ki jagah kya naam?
