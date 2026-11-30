# AI prospect research: find the right companies and their buyers

Status: **R1–R4 built** (2026-11-17): target profile, company discovery and review, decision makers and purchase team at approved companies, contacts (purchase team address as its own contact, company phone, Hunter or ZeroBounce check on any list), outreach (AI opening lines, LinkedIn notes, replies → leads). Cold sending stays off until the owner switches it on. Builds on Prospecting (`docs/prospecting-pipeline-plan.md`).

## The job

A seller tells VentaIQ what they sell and where (for example *"We are a Singapore maker of
industrial water filters; we want buyers in India"*). VentaIQ's AI then:

1. writes a **target profile**: industries, kinds of company, size, cities, the buyer job titles
   (purchase head, procurement manager, VP operations…), keywords and what to leave out;
2. **finds companies** that fit, each with a fit score, the reason and the web pages it is based on;
3. finds the **decision makers and the purchase team** at the companies the owner approves;
4. finds their **contact** (email first, phone where published);
5. hands them to **outreach**: a personal cold email (built, sending off) and the LinkedIn queue.

Everything is shown with its source link, and the owner approves before anything is contacted.

## Where the data comes from (all public, no LinkedIn crawling)

| Step | Source | Cost |
|---|---|---|
| Target profile | The org's business profile + products + the owner's goal, through the AI | AI credits (one call) |
| Companies | **Gemini with Google Search grounding** (`AiCoreService.generateGroundedText`, already used for live prices): searches the web and returns the pages it used | ~$0.014 a search + tokens, from AI credits |
| Companies (more) | Directories the Capture extension already reads (IndiaMART, trade portals), RERA / association lists, CSV imports | free |
| Decision makers | The company's own website: leadership / team / about / management pages, read with `safeFetch` and extracted by the AI | free fetch + small AI call |
| Purchase team | The company's "vendor registration" / "supplier" / "procurement" / "contact" pages: `purchase@`, `procurement@`, vendor portals | free |
| Decision makers (more) | Grounded search ("head of procurement at <company> India") with sources; listed companies' annual reports / key managerial persons; MCA directors for private limited companies (person-driven, MCA has no API) | AI credits / free |
| Decision makers (more) | LinkedIn search saved by a person with the extension (built), Contact info (built) | free |
| Emails | Published on the site (built), name pattern + MX (built), LinkedIn Contact info (built), optional checker (ZeroBounce and Hunter built) | free / cheap |

Not done: crawling LinkedIn with bots or its private API, bought "email databases", probing
mail servers from our servers.

## Data model

- `prospect_lists.source = 'research'`, plus `brief` (jsonb): the owner's goal and the target
  profile (`ResearchBrief`).
- `prospect_companies` (new): one row per company found for a research list: name, website
  domain, city, country, industry, fit score (0–100), fit reason, evidence links, status
  (`found` → `approved` / `rejected` → `researched`), purchase email, general email.
- `prospects.company_id` (R2): people found at a company, with the role match.
- `prospects.opener`, `replied_at`, `lead_id` (R4): the opening line and the lead a reply became.

## Build order

- **R1 (now): target profile + company discovery.** "Find companies with AI" in Prospecting:
  the goal → AI target profile (editable) → research list → background search steps (grounded,
  one city × industry query a step, up to the list's company cap, deduped by website) → company
  table with fit, reason, sources, Approve / Reject. MCP tools for each step.
- **R2: decision makers.** For approved companies: read the site's leadership / team / about /
  contact / vendor pages, the AI pulls names, titles and published contacts; a grounded search
  fills the purchase / procurement head when the site has none. People land as prospects ranked
  by how well their title matches the buyer roles.
- **R3: contacts (built).** The existing finder (published address, pattern + MX); the
  `purchase@` / `procurement@` address becomes a contact of its own ("Purchase team", greeted
  "Hello there" in email); the company's published phone (tel: links or the AI read); **Check
  emails** on any list with the org's checker: ZeroBounce or **Hunter** (free plan: 50 checks a
  month; Hunter's 451 "do not process" drops the address). Only checked emails go to cold email.
- **R4: outreach (built).** **Write opening lines**: one AI call per company writes a first
  line per contact from the fit reason and the pages found (empty when nothing true and specific
  can be said; no greeting, links or invented facts); the owner edits each line. Cold emails use
  it as `{{opener}}` (the research list's starter email begins with it). The LinkedIn queue gets
  the person with why their company fits and the line (source "AI research"). A reply to a cold
  email makes the person a lead (source email, with title, website, phone, why them, the reply)
  or joins the lead with that email, and the prospect shows Replied → the lead.

## Costs and limits

- Each research list has a company cap (default 30, at most 100) and shows the estimated number
  of searches before it starts; AI calls go through the org's AI credits and spend cap.
- Search steps run one at a time in the `prospecting` queue; pause / resume like other lists.
- Every company and person keeps the URLs it came from (shown in the table and kept for
  data-protection questions: where did you get my details).
