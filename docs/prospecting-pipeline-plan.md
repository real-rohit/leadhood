# Prospecting pipeline: find people → find emails → LinkedIn + cold email

Status: **phase 1 built** (2026-11-15): Marketing → Prospecting, `backend/src/modules/prospecting`,
MCP tools `*_prospect*`. **Phase 2 built, sending off** (2026-11-15): cold campaigns in Email marketing,
see "Phase 2 as built" below. Phases 3–4 are design only. Owner decisions still open are listed at the end.

Phase 1 as built:
- Keys are the org's own (Apollo; ZeroBounce optional), saved encrypted on the web page only, so
  the org pays the providers directly and no reseller plan is needed yet (decision 1 can change this).
- Free preview (count, 10 people, cost estimate) → draft list → Start (always asks; an AI employee
  needs the owner's OK, tier `spend`). Only people Apollo has a work email for are taken, so no
  lookup is paid for someone with no email.
- Steps run in the `prospecting` queue: search pages, enrichment in tens, checks in twenties. A
  refused key or no credits pauses the list with a fixed reason; Resume continues where it stopped.
- Checks are saved per org for 90 days; unsubscribed or blocked addresses are skipped before any
  check is paid for. Output: Send to the LinkedIn queue (people with a profile, once each) or CSV.

## Goal

The owner says who they want to reach ("purchase heads at builders in Pune with 50+ staff") and
VentaIQ:

1. builds a list of matching people,
2. finds and checks each person's work email,
3. reaches them on **email** (sent by VentaIQ, slowly and safely) and on **LinkedIn** (the existing
   queue, where a person presses Send),
4. turns anyone who replies into a lead and stops every other message to them.

## Ground rules (these shape everything below)

- **No LinkedIn scraping, no LinkedIn auto-send.** Automated scraping and messaging break
  LinkedIn's terms, and LinkedIn restricts the accounts that do it. That would be our customers'
  own accounts. The LinkedIn side stays what it is today: the extension fills the note, a person
  presses LinkedIn's own Send, at most 30 a day (`linkedin-outreach.util.ts`).
- **People data comes from a licensed B2B data provider** (Apollo, or similar) through its API,
  plus the sources we already have: RERA / CREDAI lists, CSV / Apollo exports, the Capture
  extension's directory pages.
- **Cold email never goes from the customer's main domain.** It goes from a separate sending
  domain, warmed up, with a low daily cap. One bad campaign must not put their normal mail
  in spam.
- **Only verified emails get mail.** Unknown or risky addresses are skipped.
- **One channel at a time per person**, and a reply on any channel stops all of them.

Phase 2 as built (sending off):
- Server switch `COLD_EMAIL_SENDING=on` (unset = no cold mail ever leaves; a sending cold campaign
  pauses itself), plus the owner's switch in Email marketing → Settings → Cold email, which records
  who confirmed a lawful basis and when.
- Audience source `prospect_list` (stage `verified` only; merges `{{title}}`, `{{city}}`,
  `{{website}}`). Only a `kind: cold` campaign may use it; a cold campaign must use one.
- A cold campaign sends only from an address on a domain marked "for cold mail"; warm-up cap per
  sender (20 a day, +10 every 3 days, max 100); weekdays 10:00–18:00 in the org's time zone; plain
  blocks (heading, text, button, divider, spacer) with one link at most.
- Up to 2 follow-ups (2–14 days apart; empty subject = "Re: …"), skipped for anyone who replied,
  unsubscribed or bounced. Pause on any spam report, or >3% bounces once 50 went out.
- Prospecting → a list → **Email this list** makes the audience and a cold draft.
- Not yet: a reply becoming a lead (phase 3); routing between LinkedIn and email.

Free path (2026-11-16), no Apollo needed:
- **Save from LinkedIn** (extension 1.11.0): on a LinkedIn people-search page the person saves the
  people shown into a LinkedIn list (25 a save, 150 a day per person; nothing clicked or paged).
- **Find emails (free)** on a LinkedIn list: the company website (known, or guessed from the
  company name and accepted only when the page names the company; fetched with `safeFetch`), the
  addresses its home / contact / about pages publish, else a `first.last@` guess when the domain
  has an MX record. The company's general address is kept apart. Found emails are "Unchecked"
  until the org's checker confirms them; cold email uses only checked ones.

## What already exists and gets reused

| Piece | Where | Used for |
|---|---|---|
| LinkedIn queue (import 500, AI notes, new → sent → accepted → messaged) | `backend/src/modules/social/linkedin-outreach/` | LinkedIn step, unchanged |
| Loose row parser for CSV / Apollo exports | `cleanPersonRow` in `linkedin-outreach.util.ts` | Turning provider rows into people |
| Capture extension + capture datasets | `extensions/ventaiq-capture/`, `vendors/capture-datasets.service.ts` | Company lists from directories |
| Email campaigns: throttled queue (SKIP LOCKED), unsubscribe, bounce suppression, open / click / reply tracking, consent modes | `backend/src/modules/email-marketing/` | Sending and tracking |
| Audience contacts that need not be leads (`email_audience_contacts.lead_id` nullable) | `email-audiences.service.ts` | Cold people stay out of Leads until they reply |
| Follow-up campaigns (step sequences) | `email-followup-step.service.ts` | Multi-step email sequences |
| AI drafting + per-operation budget | `AiCoreService`, `EMAIL_AI_OPERATION` | First lines and emails |

## Pipeline

```
 Search (filters)      Enrich           Verify         Route                 Reach                  Reply
 ───────────────  →  ───────────  →  ───────────  →  ──────────────  →  ─────────────────────  →  ──────────────
 provider API /      email finder    verifier:       has email? →       Email sequence          lead created,
 CSV / RERA /        (provider)      valid /         email first        (cold mode, capped)     tag Source:
 Capture             + company       risky /         else LinkedIn      LinkedIn queue          Prospecting,
                     data            invalid         queue              (person presses Send)   all steps stop
```

### 1. Search

- New **Prospect list**: a name, the filters (titles, seniority, industry, city / country,
  company size, keywords), and its source.
- `ProspectSourcePort` with one adapter per source:
  - `apollo` (first): people search API, paginated, saved page by page.
  - `csv`: reuses `cleanPersonRow`.
  - `linkedin_queue`: copies people already in `linkedin_targets`.
  - `capture`: companies from a capture dataset (people found in the next step).
- A **preview** runs first: count + 10 sample rows, and the data cost of the full list. Nothing is
  bought until the owner confirms.

### 2. Enrich

- `EmailFinderPort`: finds the work email from name + company domain. The provider's own finder
  first, a second provider as a fallback (optional, off by default).
- Fills company domain, website, size and LinkedIn profile URL when the provider has them.
- Every lookup is charged from the org's credits (a new `data_enrichment` line next to AI usage),
  with a per-list spending cap.

### 3. Verify

- `EmailVerifierPort` (ZeroBounce / NeverBounce class): `valid` / `risky` / `invalid` / `unknown`.
- Only `valid` goes to email. `risky` (catch-all domains) is a setting, off by default.
- A result is cached per address for 90 days, so the same email is never paid for twice.
- Addresses already on the org's unsubscribe or bounce list are dropped here, before any cost.

### 4. Route

Per person, by the list's channel setting (`email_first` default, `linkedin_first`, `email_only`,
`linkedin_only`):

- `email_first`: verified email → email sequence; LinkedIn only if the sequence ends with no
  reply and a profile link is known.
- No email but a profile link → LinkedIn queue (`linkedin_targets`, source `prospecting`).
- Neither → `skipped (no_contact)`.

### 5. Reach: cold email mode

A new campaign kind `cold` in email-marketing, with tighter rules than a newsletter:

- **Sender:** only addresses on a domain marked `cold` (for example `mail.<brand>.com`), with SPF,
  DKIM and DMARC checked green (we already check these for SES domains:
  `docs/email/ses-setup-runbook.md`).
- **Daily cap per sender address**, not just per minute: warm-up from 20/day, +10 every 3 days,
  up to 100/day max. The existing `sendRatePerMinute` (default 60) still applies as well.
- **Send window:** the person's working hours, Monday to Friday.
- **Plain look:** text-style template, no images, at most one link, an AI first line written
  from the person's title / company (`EMAIL_AI_OPERATION` budget). Every mail keeps the
  one-click unsubscribe and the sender's postal address.
- **Sequence:** 3 steps (day 0, +3, +7) through follow-up campaigns; stop on reply,
  unsubscribe, bounce or a LinkedIn acceptance.
- **Auto-pause guards:** bounce rate over 3% or any spam complaint in the last 200 sends pauses the
  campaign and tells the owner (reuses the campaign `paused` + `lastError` path).
- **Consent:** cold campaigns need the org's `consentMode = opt_out` **and** a one-time owner
  confirmation, stored with who and when, that they have a lawful basis to email these people.
  `opt_in_only` orgs cannot start a cold campaign.

### 6. Reply

- An email reply (already tracked: `email_campaign_recipients.replied_at`) or a LinkedIn
  acceptance creates or links a **lead** with the tag `Source: Prospecting` and the list name.
- AI sorts the reply: `interested`, `not_now`, `wrong_person`, `unsubscribe`. `unsubscribe`
  goes on the org's list; `interested` makes a task for the lead's owner.
- Every other pending step for that person is cancelled.

## Data model (new tables, additive migration)

- `prospect_lists`: id, organization_id, name, source, filters (jsonb), channel_mode,
  spend_cap, status (`draft` / `building` / `ready` / `running` / `done` / `paused`), counts,
  created_by, timestamps.
- `prospects`: id, organization_id, list_id, name, title, company, company_domain, city,
  country, profile_url, profile_slug, email, email_status, email_checked_at, provider,
  provider_ref, stage (`new` / `enriched` / `verified` / `emailing` / `linkedin` / `replied` /
  `skipped`), skip_reason, lead_id, linkedin_target_id, timestamps.
  Unique (organization_id, lower(email)) and (organization_id, profile_slug).
- `email_verifications`: email, status, checked_at, provider. Shared cache keyed by address;
  holds no org data.
- `email_domains.purpose`: add `cold`. `email_campaigns.kind`: add `cold`.
  `email_addresses.daily_cap` + `warmup_started_at`.

## Jobs

BullMQ queue `prospecting`: `build-list` (search pages), `enrich` (batches of 25), `verify`
(batches of 50), `route`. Each job checks the list's spend cap first. Like other workers, they
stay off under `DISABLE_BACKGROUND_WORKERS=true`.

## Screens, MCP, languages, landing page

- **Web:** Marketing → Prospecting. The list builder (filters, preview, cost, confirm), the list
  table (stage chips, email status, channel) and per-list stats (found / verified / sent / replied
  / leads). Settings → Email gets "Cold sending domain" and the warm-up view.
- **App:** list stats and replies only (building lists stays on the web).
- **MCP tools** (same permissions as the web): `prospect_list_preview`, `prospect_list_create`,
  `prospect_list_get`, `prospect_list_start`, `prospect_list_pause`, `prospects_list`. Add a
  hints entry in `mcp-hints/hints.ts` + titles in `webMcpHints.ts`; prompts preview first and ask
  before spending or sending.
- **Text:** all new strings in English with i18n entries; run the export and translate
  `missing.json` until 0 missing.
- **Landing page:** treat it as **experimental** until the owner says otherwise. Not on
  ventaiq.ai yet (CLAUDE.md rule); ask before adding.

## Build order

1. **Phase 1, list + enrich + verify** (no sending): ports, Apollo + one verifier adapter,
   tables, jobs, list screen, MCP tools. Output is a clean list that can be pushed to the
   LinkedIn queue or exported. Useful by itself.
2. **Phase 2, cold email mode**: cold domain, daily caps + warm-up, send window, auto-pause
   guards, consent confirmation, 3-step sequence.
3. **Phase 3, reply handling + routing**: lead creation, AI reply sorting, cross-channel stop,
   `email_first` / `linkedin_first` routing.
4. **Phase 4**: second email finder fallback, per-list A/B first lines, app screens.

Tests: unit specs for routing, caps and guards; a db spec like `email-marketing.db.spec.ts` for
"cold campaign skips unverified / unsubscribed / over-cap"; provider adapters with recorded
responses (no live paid calls in CI).

## Risks

- **Law.** India's DPDP Act 2023 is consent-based with narrow exceptions, so cold B2B email to
  Indian individuals is a grey area. GDPR (EU) allows B2B outreach only under legitimate interest
  with an easy opt-out. CAN-SPAM (US) is opt-out. **Get a lawyer's view before Phase 2 ships.**
  Until then, keep cold email off by default and per-org opt-in.
- **Deliverability.** Many customers sending cold mail from one shared SES account can hurt
  everyone. Cold mail should go from each customer's own domain identity, and if possible
  a separate SES configuration set or IP pool.
- **Cost.** Enrichment + verification costs money per person, so the preview + spend cap is
  required, not optional.
- **Provider terms.** Check that Apollo's (or the chosen provider's) API terms allow use inside a
  multi-tenant product. Many plans don't; a partner / reseller plan may be needed.

## Owner decisions needed

1. Data provider and budget: Apollo API (needs a partner plan for multi-tenant use) or another
   provider? Who pays: VentaIQ credits resold, or each org brings its own API key?
2. Email verifier choice (ZeroBounce / NeverBounce / provider's own).
3. Markets for cold email at launch: India only, or international (changes the legal work)?
4. Is this experimental (off the landing page) for now? This plan assumes yes.
