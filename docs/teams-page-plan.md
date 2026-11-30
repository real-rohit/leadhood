# Teams page — poore Operations ke liye (plan, 30 Oct 2026)

Owner: Teams page par khulte hi sab saamne dikhe. Team ka dayra poora Operations hai.

## Pehli nazar (bina click)
- Upar 4 number: teams, aaj khule kaam, late, bina team ke log.
- Har team ek card: naam, lead, log (avatar), **kya sambhalti hai** (steps, checklists, forms), aaj khule / late / time par %, aur roz ki limit ke saamne aaj ka load.
- Daayein **Bina team** column: log jo kisi team mein nahi; kheench kar team mein daalo.

## Team kholne par (card hi bada ho, ya drawer) — tabs
| Tab | Kya |
|---|---|
| Log | Har bande ka aaj khula / late / ho gaya, chhutti par to backup kaun. Add / hatao, lead banao. |
| Kaam | Team ka saara khula kaam (FMS steps, checklists, kaam do, forms) ek list mein, late upar. |
| Hafte ka plan | Calendar ka chhota hissa: is team ki line, wahi drag-drop. |
| Score | Hafte-dar-hafte time par %, kaun aage kaun peeche. |
| Sambhalti hai | Kaunse FMS steps, checklists, forms is team ke hain; shift / kaam ke din; roz ki capacity. |

## Team se Operations judna (dayra)
- **FMS step → team:** step ke log = team ke log (team badli to step khud badle).
- **Checklist → team:** checklist team ko; team ke kisi ek ko ya baari-baari (rotation).
- **Form → team:** form kaun bhare = team.
- **Kaam do / Plan:** team ko kaam ek click mein (sab ko ya lead ko).
- **Filter har jagah:** Ek nazar, PC follow-up, Tasks, Scoreboard mein "team" filter.

## Slices
T1 page: summary, team cards with live numbers, bina-team column + drag → T2 team drawer (Log, Kaam, Score) → T3 "Sambhalti hai": steps / checklists / forms link (backend: `work_teams.handles`) → T4 hafte ka plan tab → T5 team filter in Ek nazar / PC follow-up / Tasks → T6 MCP (team stats, handles).

30 Oct (build): T1–T6 bane. Migration 0222 (`work_teams.handles`, `daily_capacity`, `shift`). Backend: teams overview (team + har bande ke aaj khule / late / aaj hue, 4 hafte ka time par %, chhutti + backup, bina team ke log), team ka kaam, score (8 hafte, har banda), sync (team ke steps par team ke log, checklists par lead). Web: summary, live team cards, bina-team column se drag, team drawer (Log, Kaam, Hafte ka plan → calendar `?team=`, Score, Sambhalti hai). Team filter: Ek nazar, PC follow-up. MCP: get_teams_overview, get_team_work; save_team mein handles / dailyCapacity / shift. Forms ke liye team abhi sirf "juda" dikhata hai; form audience apne aap nahi badalta. Tasks page par team filter abhi nahi.
