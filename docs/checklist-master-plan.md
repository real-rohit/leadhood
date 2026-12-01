# Checklist Master: owner controls (plan, 29 Oct 2026)

Owner ka feedback: page par owner ke liye koi control nahi hai, row par click karne se checklist ka data nahi khulta, aur right side ka "Add a task" card hamesha khula rehta hai, jo ajeeb lagta hai. Platform feature-rich aur dynamic hona chahiye.

Abhi kya hai: list (task, doer, when, proof), 4 hafte ka %, row click karne par wahi side form edit ke liye, `active` flag (UI mein sirf badge dikhta hai), delete (API / MCP), grace, holiday rule, lock.

## Slices

| # | Kya | Done kab |
|---|---|---|
| K1 Layout | Side card hatao. "Add a task" ek drawer mein khule. Table poori width mein ho, columns: Task, Doer, When, Proof, Status (Chalu / Ruka / Band), Score 4 hafte, Agli baar. Har row par ⋮ menu. | Page par card na dikhe, phone par bhi sahi dikhe |
| K2 Row controls | ⋮ menu: Edit, Pause (kab tak, us din apne aap chalu), Resume, Stop (aakhri din), Doer badlo (kis din se, purane task bhi ya nahi), Duplicate, Agli baar skip, Delete (pakka karne ke baad). Bulk select: pause / resume / doer badlo / group badlo / delete. | Har action ka asar agle din ke task par dikhe |
| K3 Detail drawer | Row par click karne par drawer khule: summary, agli 10 tareekh (chhutti ke baad wali shift ke saath), history (har baar: time par / late / miss, photo ya number proof), score ka trend, kisne kya badla (change log). | Ek checklist ka poora haal ek jagah |
| K4 Filter / search | Search, doer, department, group, status, proof, "score kam" filter; sort; count; CSV export. | |
| K5 Aur rules | End date, pause-until, miss hone par kisko batana hai (escalation), proof ki approval, time se pehle reminder. Sab ki default band, owner on kare. | |
| K6 MCP | `pause_checklist` / `resume_checklist` / `handover_checklist` / `get_checklist_history`, aur `list_checklists` mein status aur score. | Claude se "Palak ki saari checklist 5 Nov tak Asim ko do" chal jaye |

Schema (additive, IF NOT EXISTS): `paused_until date`, `ends_on date`, `skip_dates jsonb`, `escalate_to jsonb`, `remind_before_minutes int`, `proof_approval bool`. Change log: `task_events` mein (naya table nahi).

Order: K1 → K3 → K2 → K4 → K6 → K5. Har commit par [skip apk]. Mobile app par checklist kaise dikhti hai, wo is plan mein nahi hai.

29 Oct (build): K1–K6 bane. Backend: migration 0220 (paused_until, ends_on, skip_dates, escalate_to, remind_before_minutes); pause/resume/stop/skip/handover/duplicate/bulk; detail (agli 10 tareekh, history + proof, hafte ka %, change log); miss par escalation, due se pehle reminder (scheduler). Web: side card hata, add/edit drawer, row click = detail drawer, ⋮ menu, bulk bar, filters (search, doer, status, proof, kam score), CSV. MCP: get_checklist, checklist_action; save_checklist mein endsOn / escalateTo / remindBeforeMinutes. Proof approval nahi bana (alag kaam). Local DB par test org nahi, isliye browser mein click-through baaki.
