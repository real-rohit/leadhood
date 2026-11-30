# Meta audiences (package M2)

Customer-list audiences on the Meta ad account, built from real buyers and quality signals. Off until the owner
switches it on (Settings → Meta Ads → Meta audiences); switched off = no Graph call at all.

| File | What |
|---|---|
| `meta-audiences.rules.ts` | Pure rules: settings, people, lists, hashed rows, diff, batches, minimums, countries, lookalike decisions |
| `meta-audiences.data.ts` | SQL readers (leads + funnel + flags, sales ledger in `withOrg`, own / vendor numbers) |
| `meta-audiences.service.ts` | Status, dry run, sync, lookalikes, Meta sizes, entry points for campaigns (M1) and boosts, daily job |
| `../mcp/mcp-meta-audiences.*` | MCP tools (same rules as REST) |
| Migration `0474_meta_audiences.sql` | `meta_audiences`, `meta_audience_members`, `meta_audience_syncs` (RLS forced) |
| Web | `frontend/src/components/meta-ads/MetaAudiencesCard.tsx` |

## Lists

| Key | Rule (defaults) |
|---|---|
| `buyers` | A non-cancelled sale (S1 ledger) in the last 730 days, or a lead in a Won stage (setting) |
| `buyers_value` | Buyers with an amount; value-based list, LOOKALIKE_VALUE = the person's total in the main currency (exact + estimated, setting) |
| `qualified` | Lead funnel: qualified stage, visit or sale in the last 365 days (buyers included) |
| `visitors` | A visit (Ad ROI visit form) in the last 365 days |
| `family:<slug>` / `type:<slug>` | Buyers per product family / qualified per customer type; off by default |
| `exclusion` | Existing customers, lost in the last 90 days, junk, chatted in the last 30 days |
| `lal:<seed>` | Lookalikes of `buyers_value` (value-based), `buyers`, `qualified` |

Order: a person with an opt-out, block, vendor, own-number or test flag on any lead is in **no** list (not even the
exclusion list: excluding them would still send their data). Junk is in no seed. The exclusion list goes on every
campaign Leadhood makes (`targetingFor`), so exclusions win over seeds. Vendors are no longer uploaded (the first
version put them in the exclusion list).

Minimums: a seed is sent from 100 people (data minimisation; Meta's lookalike source minimum); the exclusion list
from 1. An audience already on Meta keeps syncing below the minimum so removals (opt-outs) still go.

## Meta's documented behaviour (Marketing API, read 2026-11-24)

- Customer list: `POST act_<id>/customaudiences` (`subtype=CUSTOM`, `customer_file_source`); terms must be accepted
  (error subcode 1870090). https://developers.facebook.com/docs/marketing-api/audiences/guides/custom-audiences
- Add `POST /{id}/users`, remove `DELETE /{id}/users` (here: POST with `method=DELETE`), ≤ 10,000 rows per call,
  session `session_id` / `batch_seq` / `last_batch_flag`; answer `num_received`, `num_invalid_entries`; changes take up
  to 24 h. https://developers.facebook.com/docs/marketing-api/reference/custom-audience/users/
- `POST /{id}/usersreplace` swaps the list and "does not reset your ad set's learning phase" (add / remove does);
  one at a time, 90-minute session, same schema, cannot switch value-based.
  https://developers.facebook.com/docs/marketing-api/reference/custom-audience/usersreplace/
- Keys and normalisation (EMAIL, PHONE, FN, LN, CT, COUNTRY hashed with SHA-256; EXTERN_ID not hashed): see the
  custom audiences guide, "Hashing and normalization".
- Value-based: `is_value_based=1`, column LOOKALIKE_VALUE (non-negative number); its lookalike is value-based.
  https://developers.facebook.com/docs/marketing-api/audiences/guides/value-based-lookalike-audiences
- Lookalike: `subtype=LOOKALIKE`, `origin_audience_id`, `lookalike_spec.ratio` 0.01–0.20; source ≥ 100 people from a
  country; from v27.0 `country` / `location_spec` are not accepted (location on the ad set). "Facebook refreshes
  members in a lookalike every 3 days if the lookalike belongs to an ad set."
  https://developers.facebook.com/docs/marketing-api/audiences/guides/lookalike-audiences
- No match-rate number is documented: `approximate_count_lower_bound` / `_upper_bound` are Meta's size estimate;
  `operation_status` 411 = low match rate. Limits: 500 customer-list audiences and 500 lookalikes per ad account.

## Sync

Per audience: desired rows (hashed) vs `meta_audience_members` → add / remove only the difference; a changed person
(new email, new value) is removed with the old row and added with the new one. `syncMethod=auto` uses replace for
audiences used by an active ad set (no learning reset) and add / remove otherwise. Each accepted batch is written to
the members table at once, so a failed run resumes with only what is left; the same data twice sends nothing.
Lookalikes: made when the seed has 100 people on Meta and a country has 100+ people (and 5 %+ of the seed); made
again only when ratio / countries change (Meta cannot edit one) or, while no active ad set uses it (Meta does not
refresh it), when the seed changed by `recreateChangePct` (50 %) since it was made. The old id is kept in
`previous_ids` (older ad sets keep using it).

Compatibility: `metadata.audienceState` (`seedId` = qualified, `lookalikeId` = best lookalike, `exclusionId`) is still
written for the campaign builder and boosts, which read it directly today.

## Tests

`meta-audiences.rules.spec.ts` (20) and `meta-audiences.db.spec.ts` (10, `META_AUDIENCES_TEST_DATABASE_URL`, needs
0464, 0470, 0474; fake Graph API: switch off = no calls, dry run, named lists, hashing, value-based, lookalikes,
idempotent second sync, opt-out removal, resume after a failed batch, replace for an active ad set, M1 targeting,
tenant isolation with RLS checked by a non-superuser role).
