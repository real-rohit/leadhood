# Meta pixel on hosted pages (package M5)

Puts the business's Meta pixel on the pages Leadhood hosts for it (website and landing pages,
public catalogs, pitches), consent first, and counts every event once together with the server's
Conversions API events. **Off by default** (no `site_pixel_settings` row = off).

## Pieces

| Where | What |
|---|---|
| `site-pixel.util.ts` | Pure rules: settings, what a page may load, beacon cleaning, server copy, health numbers |
| `site-pixel.service.ts` | Settings (owner/admin write, manager read), public config, beacon intake, server copy job (every 30 s, off with `DISABLE_BACKGROUND_WORKERS`), health, "check my pages" |
| `site-pixel.controller.ts` | `GET/PATCH /sites/pixel`, `GET /sites/pixel/health`, `POST /sites/pixel/check`; public `GET /public/pixel/config?kind=&ref=`, `POST /public/pixel/events` |
| migration `0476_site_pixel.sql` | `site_pixel_settings`, `site_pixel_events` (RLS enabled + forced) |
| `frontend/src/lib/site-pixel.ts` | Browser loader: consent, lazy `fbevents.js`, events with ids, beacons |
| `frontend/src/components/site-pixel/SitePixel.tsx` | Banner (page's colours and language) + PageView / catalog ViewContent |
| MCP | `get_site_pixel_settings`, `update_site_pixel_settings` (a person decides, never an AI employee), `get_site_pixel_health`, `check_site_pixel_pages` |

## Rules

- **Which business:** a page never says which pixel to use. The server finds the business from the
  page itself (published site subdomain, public catalog slug, live pitch slug) and answers with that
  business's pixel or `{ enabled: false }`. Beacons are stored only for that business.
- **Page kinds:** site + catalog on by default once the pixel is on; pitches off (written for one
  client). Proforma (buyer link) and order pages: never, cannot be switched on (they are served by the
  backend and never mount the loader).
- **Consent modes:** `ask` (default: banner, the script is not even downloaded before Allow; choice
  kept per pixel in `localStorage`, asked again when the pixel or mode changes; "Ad cookie settings"
  link at the end of the page to change it), `no_ask` (only with an explicit owner confirmation, saved
  with who and when), `off` (no browser pixel).
- **Events** (Meta standard names, own random id `px.<32 hex>` each, at most once per action and page):
  PageView (each page path), ViewContent (catalog page with up to 20 product ids; a product opened),
  Contact (click-to-WhatsApp on the site), Lead (site contact form / site form, after the server saved
  it). Content ids are CRM product ids, the item id our Meta catalog sync uses. Nothing personal is
  passed to the pixel; `autoConfig` is set to false (no automatic events or page scraping).
- **Deduplication** (Meta: same `event_name` + `event_id`, same pixel, within 48 h):
  PageView / ViewContent / Contact get a server copy with the browser's id (to the same pixel, with
  `fbp`/`fbc`, user agent, IP, page URL). The website Lead's server copy is the CRM's own Conversions
  API Lead: the form sends `click.leadEventId`, kept on the website attribution, and
  `capiEventId()` uses it for the website `lead` milestone. No second server Lead is sent (Meta only
  documents browser ↔ server deduplication). The pixel should be the Conversions API dataset; the
  settings warn when it is not.

## The consent rule for server events (decided here)

When the business has the pixel on for a page, the page tells the server the visitor's choice with
every enquiry (`click.consent`):

- `granted` → browser pixel + server copies + the CRM's website events (Lead, Qualified, Purchase…
  for ad leads), all with matching ids.
- `denied` (pressed "No thanks", **or never answered the banner** in `ask` mode) → nothing about this
  visitor goes to Meta from the page, browser or server: no beacon, no server copy, and `channelOf()`
  drops the lead's website channel (`consent === 'denied'`). The lead still counts in Leadhood's own Ad
  ROI (the ad click stays on the attribution).
- Pixel off for the page, or mode `off` → no consent field: the server behaves exactly as before M5
  (website Conversions API events for ad leads with a click id).

Why: where the business says consent is required, sending the same person's data server-side after
they said no (or before they said yes) would defeat the banner. Mode `off` keeps today's
server-only behaviour, which the business had already chosen.

## Data kept

`site_pixel_events`: event name and id, page kind / ref / path / URL, product ids, `fbp`/`fbc`.
User agent and IP only until the server copy is done (then cleared). Rows are deleted after 30 days.

## Content security

No `Content-Security-Policy` header is set by the app today. If one is added: `script-src
https://connect.facebook.net`, `img-src`/`connect-src https://www.facebook.com`. A pitch's own HTML
runs in a frame with `connect-src 'none'`; the pixel lives in the parent page.

## Tests

`site-pixel.util.spec.ts` (unit, incl. the `meta-capi.util` website changes),
`site-pixel.db.spec.ts` (needs `SITE_PIXEL_TEST_DATABASE_URL` + migration 0476; fake Graph API).
