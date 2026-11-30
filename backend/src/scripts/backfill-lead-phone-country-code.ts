/**
 * One-time cleanup: add the country code to `leads.phone` values that were saved as a bare
 * Indian mobile (10 digits starting 6-9, or 0 + those 10 digits). New writes already store the
 * full number (see `toStoredLeadPhone` in leads/utils/phone.util.ts); this fixes old rows.
 *
 * Why it matters: a bare 10-digit number made the AI prompt / Validate rule judge treat Indian
 * home buyers as "non +91" international buyers (USD quote, "first time importing?", reply blocked).
 *
 * Usage:
 *   npm run backfill:lead-phone-country-code                  # dry run: counts + sample, no change
 *   npm run backfill:lead-phone-country-code -- --execute     # apply
 *   ... -- --execute --org <organizationId>                   # one org only
 *
 * On prod (inside the backend container):
 *   node dist/src/scripts/backfill-lead-phone-country-code.js --execute
 *
 * Safe to re-run: only rows that still match the bare-local pattern are touched. Lead lookups
 * match on the last 10 digits, so the stored format change does not break matching or chats.
 * Only `leads.phone` and `updated_at` change; nothing is sent to any customer.
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import {
  normalizeDefaultCountryCode,
  toStoredLeadPhone,
} from '../modules/leads/utils/phone.util.js';

dotenv.config({ quiet: true });

const execute = process.argv.includes('--execute');
const orgArgAt = process.argv.indexOf('--org');
const orgId = orgArgAt > 0 ? process.argv[orgArgAt + 1] : null;

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const sql = postgres(dbUrl, { max: 2 });

const BARE_LOCAL = '^0?[6-9][0-9]{9}$';
const BATCH = 500;

async function main(): Promise<void> {
  const orgs = await sql<
    { id: string; name: string; default_country_code: string | null }[]
  >`
    select o.id, o.name, o.settings->>'defaultCountryCode' as default_country_code
    from organizations o
    where ${orgId ? sql`o.id = ${orgId}` : sql`true`}
  `;

  let grandTotal = 0;
  for (const org of orgs) {
    const cc = normalizeDefaultCountryCode(org.default_country_code);
    if (cc !== '91') {
      // Only Indian-mobile patterns are matched; skip orgs whose home country is not India.
      console.log(`[skip] ${org.name}: default country code ${cc}`);
      continue;
    }

    const [{ count }] = await sql<{ count: number }[]>`
      select count(*)::int as count from leads
      where organization_id = ${org.id}
        and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') ~ ${BARE_LOCAL}
        and phone !~ '^\\+'
    `;
    if (!count) continue;
    grandTotal += count;
    console.log(
      `\n${org.name} (${org.id}): ${count} lead(s) without country code`,
    );

    const sample = await sql<
      { id: string; name: string | null; phone: string }[]
    >`
      select id, name, phone from leads
      where organization_id = ${org.id}
        and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') ~ ${BARE_LOCAL}
        and phone !~ '^\\+'
      order by created_at desc
      limit 10
    `;
    for (const row of sample) {
      console.log(
        `  ${row.id}  ${row.name ?? ''}  ${row.phone} -> ${toStoredLeadPhone(row.phone, cc)}`,
      );
    }

    if (!execute) continue;

    let fixed = 0;
    for (;;) {
      const rows = await sql<{ id: string; phone: string }[]>`
        select id, phone from leads
        where organization_id = ${org.id}
          and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') ~ ${BARE_LOCAL}
          and phone !~ '^\\+'
        limit ${BATCH}
      `;
      if (!rows.length) break;
      let changedInBatch = 0;
      for (const row of rows) {
        const next = toStoredLeadPhone(row.phone, cc);
        if (!next || next === row.phone) continue;
        await sql`update leads set phone = ${next}, updated_at = now() where id = ${row.id}`;
        changedInBatch++;
      }
      fixed += changedInBatch;
      if (!changedInBatch) break; // nothing convertible left — avoid looping forever
    }
    console.log(`  fixed ${fixed}`);
  }

  console.log(
    `\n${execute ? 'Done' : 'Dry run'}: ${grandTotal} lead(s) matched${execute ? '' : ' — re-run with --execute to apply'}.`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
