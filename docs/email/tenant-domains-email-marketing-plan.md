# Tenant domains, email and email marketing — plan

Goal: a VentaIQ tenant runs its business on its **own domains**: sends and receives mail
(several domains, several addresses), sends **email marketing** to its customers, hosts
**web pages with CTAs and lead forms**, and opens **VentaIQ itself on its own domain**
(like `app.stoneexpert.in`, the Slack-style model). Mobile apps come later.

Every workstream ships **all layers** in the same branch, never backend alone:

1. Backend (Nest module, Drizzle schema + additive `IF NOT EXISTS` migration, specs).
2. Web UI/UX (dashboard pages, empty / loading / error states, owner vs agent views).
3. i18n: every new string in `frontend/src/i18n/app/*.ts` (`{english, hinglish, hindi}`); code strings English only.
4. MCP tools (same permissions as the app) + `frontend/src/components/mcp-hints/hints.ts` entry
   + titles in `frontend/src/i18n/app/webMcpHints.ts`; `node scripts/check-mcp-hints.mjs` passes.
5. AI agent: tools registered in `backend/src/modules/ai-employees/policy/tool-tiers.ts` with the
   right tier (sends / deletes = approval tier), and the AI employees can use the feature.
6. Tests: unit specs for utils, db specs for services; CI (`backend-tests.yml`, `web-hooks-check.yml`) green.

## What exists (origin/master)

- **Sites**: AI site generation, pages, blog, publishing, one custom domain per site (CNAME + TXT,
  Traefik file config from `site-domain.util.ts`), lead form (name/phone required) → CRM lead.
- **Mail**: `email_domains` (inbound + `sendOnly` send-as domains, per-domain DKIM keys),
  addresses, forwarding, read-only mailboxes, inbound server for many domains. Outbound
  `email-sender.service.ts`: `direct` (MX on port 25, DKIM-signed) with relay fallback,
  `EMAIL_SEND_MODE=relay` + `EMAIL_RELAY_URL`, and a per-domain relay (`fallback|always`).
- **Marketing**: WhatsApp broadcasts and follow-ups only. No email campaigns.
- **White-label VentaIQ domain**: nothing.

## The port 25 blocker

Direct-to-MX needs outbound port 25, which AWS blocks (request pending) and Hostinger may
block too. **Do not depend on it.** Send through an authenticated relay on 587 / the SES API
(443), which no provider blocks:

- Platform relay = **Amazon SES** (SESv2). Each tenant send domain is registered in SES as an
  email identity with **BYODKIM** (our existing per-domain DKIM key + selector), so the tenant's
  DNS records stay the ones we already show, plus the SES SPF include / custom MAIL FROM.
- Keep `direct` as an option for when port 25 opens; default prod to `relay`.
- Bounces and complaints come back via SES → SNS → a signed webhook → suppression list.
- Prod env changes (`EMAIL_SEND_MODE`, SES keys) need the owner's go-ahead.

## Workstreams (parallel branches)

### A. Sending infrastructure — `claude/email-ses-sending`
- SESv2 provider: create / verify / delete identity on add / verify / delete send domain
  (BYODKIM), MAIL FROM subdomain, status sync; DNS records shown include SES's needs.
- Sender: `ses` mode (API) next to `direct` / `relay`; per-org daily caps; retries.
- SNS webhook (signature-verified) → `email_events` (delivered / bounce / complaint) and an
  org-level `email_suppressions` table checked before every send.
- UI: Email settings → domains list shows sending status (SES verified, DKIM, SPF, DMARC),
  "Check again", and bounce / complaint rates. Multiple domains and addresses per org.
- MCP + agent: send-domain tools report SES status; `list_email_suppressions`,
  `remove_email_suppression`.

### B. Email marketing — `claude/email-marketing`
- Audiences: from lead filters / segments / tags / CSV, with consent + suppression applied.
- Templates: block editor (reuse site blocks where possible), merge fields, AI draft, test send.
- Campaigns: draft → test → schedule / send now; throttled BullMQ queue per org; pause / resume.
- Compliance: one-click unsubscribe (`List-Unsubscribe` + `List-Unsubscribe-Post`), public
  unsubscribe page per org domain, physical address footer.
- Tracking: open pixel + click redirect (on the tenant's domain when set), per-campaign report;
  clicks / replies update the lead timeline.
- Sequences: email steps inside existing follow-up campaigns (channel = email).
- UI pages: Email Marketing (campaigns, audiences, templates, reports). MCP tools + hints +
  agent tools (drafts are free, sends need approval).

### C. White-label VentaIQ on the tenant's domain — `claude/whitelabel-app-domain`
- `org_app_domains` (e.g. `app.tenant.com`): CNAME to the app host + TXT verify, Traefik
  config + certificate like site domains.
- Backend: resolve org from `Host`; CORS allow-list for verified app domains; auth links,
  emails and OTPs use the org's app domain.
- Frontend: Next middleware reads the host → org branding (logo, colors, name, favicon) on the
  login page and app shell; login on that host lands in that org only.
- UI: Settings → App domain (setup steps, DNS check, status). MCP tools + hints + agent.

### D. Sites: forms, CTAs, landing pages — `claude/site-forms-landing`
- Form builder: several forms per site, custom fields (map to lead fields), required flags,
  thank-you message / redirect, spam guard (honeypot + rate limit).
- Per-form routing: lead source, tags, stage, routing rule / agent, auto WhatsApp + email reply.
- CTA blocks (call, WhatsApp, form, download) placeable on any page; landing pages for
  campaigns with UTM capture into the lead.
- Several domains per org (site domain per landing page), not just one.
- UI in the site editor, form submissions view, MCP tools + hints + agent.

## Needs the laptop / owner (not doable from a cloud session)
- Check the AWS port 25 request and create SES credentials (AWS sign-in expired in the cloud session).
- `ssh coolify`: test outbound 25 / 587, set prod env, add Traefik wildcard / on-demand TLS.
- Any prod deploy, restart or env change: owner's go-ahead first.
