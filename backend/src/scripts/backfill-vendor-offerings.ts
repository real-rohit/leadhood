/**
 * Backfill vendor_profiles / vendor_offerings from leads whose customer type runs in `collect` mode
 * (docs/future-plans/vendor-segment-audit-2026-10-12.md §5, Phase 2).
 *
 * Before collect mode existed, a vendor's own product was saved into the BUYER facts (`material`,
 * `materialOffered` is an alias of it, `property_type`, `materialName`). This reads those values for
 * every lead in a collect-mode type and turns them into `ai_draft` offerings, one per listed name,
 * plus a profile seeded from company / city / phone. It never writes buyer facts and never overwrites
 * a confirmed offering (same ON CONFLICT rule as the live tool).
 *
 * Two data-driven filters keep junk out (no industry words in code):
 *   - a value made only of the org's category/alias words or generic words ("Marble", "granite",
 *     "Italian Marble") says nothing about WHAT the vendor sells → skipped;
 *   - a value whose distinctive words match an active broadcast template offer (title, template name
 *     or linked product names) is the offer's product copied into the lead by the old buyer flow,
 *     not the vendor's supply → skipped (reported, so the team can add them by hand if real).
 *
 * Catalog link + embedding are NOT done here (they need the app's AI config): the running backend
 * enriches pending offerings itself every few minutes (VendorsService self-heal), or run
 * POST /vendors/reindex · MCP reindex_vendor_offerings.
 *
 * Usage (from backend/):
 *   npx tsx src/scripts/backfill-vendor-offerings.ts                 # dry-run, all orgs
 *   npx tsx src/scripts/backfill-vendor-offerings.ts --org <uuid>    # one org
 *   npx tsx src/scripts/backfill-vendor-offerings.ts --execute       # write
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import {
  normalizeOfferingName,
  parseOfferedRate,
  splitOfferingNames,
} from '../modules/vendors/vendor-offering-name.util.js';
import { buildDemandVocabulary, missingDemandName } from '../modules/products/missing-demand.util.js';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const execute = process.argv.includes('--execute');
const orgArgIdx = process.argv.indexOf('--org');
const onlyOrg = orgArgIdx >= 0 ? process.argv[orgArgIdx + 1] : null;

/** Lead-field keys orgs have used for "what the vendor offers" (generic names first, then common aliases). */
const OFFER_KEYS = ['productOffered', 'vendorProductOffered', 'product_offered', 'materialOffered', 'vendorMaterialOffered', 'product', 'material', 'material_type', 'materialName', 'property_type', 'productTypeInterest'];
const COMPANY_KEYS = ['companyName', 'company', 'company_name', 'firmName'];
const CITY_KEYS = ['vendorCity', 'companyCity', 'city', 'location'];

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.filter((x) => typeof x === 'string').join(', ') || null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  if (!s || s === '__DECLINED__' || s === '__NOT_RELEVANT__' || s === 'string') return null;
  return s;
};
const first = (obj: Record<string, unknown>, keys: string[]): string | null => {
  for (const k of keys) {
    const v = str(obj[k]);
    if (v) return v;
  }
  return null;
};
const words = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((w) => w.length >= 3);

async function main() {
  const sql = postgres(dbUrl!, { max: 1 });
  console.log(`${execute ? 'EXECUTE' : 'DRY-RUN'}${onlyOrg ? ` — org ${onlyOrg}` : ' — all orgs'}\n`);
  try {
    const types = await sql`
      SELECT sp.organization_id, sp.segment_id, ns.label
      FROM segment_playbooks sp JOIN nurture_segments ns ON ns.id = sp.segment_id
      WHERE sp.is_active AND sp.mode = 'collect'
        ${onlyOrg ? sql`AND sp.organization_id = ${onlyOrg}` : sql``}`;
    if (!types.length) {
      console.log('No customer type is in collect mode — set mode=collect on the Vendor / Supplier type first.');
      return;
    }

    let vendorsTouched = 0;
    let offeringsWritten = 0;
    let skippedGeneric = 0;
    const skippedTemplate: string[] = [];

    for (const t of types) {
      // Org vocabulary: category names + aliases (same as the live missing-demand logic).
      const cats = await sql`SELECT name, aliases FROM product_categories WHERE organization_id = ${t.organization_id} AND deleted_at IS NULL`;
      const vocab = buildDemandVocabulary({
        categoryNames: cats.flatMap((c: any) => [c.name, ...(Array.isArray(c.aliases) ? c.aliases : [])]),
      });
      // Active broadcast template offers: their product words are contamination, not supply.
      const offers = await sql`
        SELECT t.title, t.template_name,
          coalesce((SELECT string_agg(p.name, ' ') FROM products p WHERE p.id::text IN (SELECT jsonb_array_elements_text(t.product_ids))), '') AS products
        FROM template_offers t WHERE t.organization_id = ${t.organization_id} AND t.is_active`;
      const templateWords = new Set<string>();
      for (const o of offers) for (const w of words(`${o.title} ${o.template_name} ${o.products}`)) {
        if (!vocab.categoryWords.has(w) && !vocab.genericWords.has(w)) templateWords.add(w);
      }

      const rows = await sql`
        SELECT l.id, l.name, l.phone, l.company,
               coalesce(ls.facts, '{}'::jsonb) AS facts,
               coalesce(ls.extracted_data, '{}'::jsonb) AS extracted
        FROM leads l LEFT JOIN lead_states ls ON ls.lead_id = l.id
        WHERE l.organization_id = ${t.organization_id} AND l.segment_id = ${t.segment_id} AND l.deleted_at IS NULL`;
      console.log(`- ${t.label} (${t.organization_id}): ${rows.length} lead(s); template words to ignore: ${[...templateWords].join(', ') || '(none)'}`);

      for (const r of rows) {
        const facts = (r.facts || {}) as Record<string, unknown>;
        const extracted = (r.extracted || {}) as Record<string, unknown>;
        const offerText = first(facts, OFFER_KEYS) ?? first(extracted, OFFER_KEYS);
        const company = str(r.company) ?? first(facts, COMPANY_KEYS) ?? first(extracted, COMPANY_KEYS);
        const city = first(facts, CITY_KEYS) ?? first(extracted, CITY_KEYS);
        const rateText = first(facts, ['offeredRate']) ?? first(extracted, ['offeredRate']);
        const sizes = first(facts, ['sizesAvailable']) ?? first(extracted, ['sizesAvailable']);
        const quantity = first(facts, ['availableQuantity']) ?? first(extracted, ['availableQuantity']);
        const grade = first(facts, ['vendorQualityGrade', 'qualityGrade']) ?? first(extracted, ['qualityGrade']);

        const names: string[] = [];
        for (const name of splitOfferingNames(offerText)) {
          const demand = missingDemandName(name, vocab);
          if (!demand) {
            skippedGeneric++;
            continue;
          }
          if (demand.words.some((w) => templateWords.has(w))) {
            skippedTemplate.push(`${r.name || r.phone}: ${name}`);
            continue;
          }
          names.push(name);
        }

        if (!names.length && !company) continue;
        vendorsTouched++;
        offeringsWritten += names.length;
        if (!execute) {
          console.log(`    ${r.name || r.phone}: ${company || '(no company)'} / ${city || '-'} → ${names.join(' | ') || '(profile only)'}`);
          continue;
        }

        const [vendor] = await sql`
          INSERT INTO vendor_profiles (organization_id, lead_id, company, contact_name, city, phone, last_contact_at)
          VALUES (${t.organization_id}, ${r.id}, ${company}, ${str(r.name)}, ${city}, ${str(r.phone)}, now())
          ON CONFLICT (organization_id, lead_id) DO UPDATE SET
            company = coalesce(vendor_profiles.company, EXCLUDED.company),
            contact_name = coalesce(vendor_profiles.contact_name, EXCLUDED.contact_name),
            city = coalesce(vendor_profiles.city, EXCLUDED.city),
            phone = coalesce(vendor_profiles.phone, EXCLUDED.phone),
            updated_at = now()
          RETURNING id`;

        const parsedRate = parseOfferedRate(rateText);
        for (const name of names) {
          const n = normalizeOfferingName(name);
          if (!n) continue;
          await sql`
            INSERT INTO vendor_offerings
              (organization_id, vendor_id, raw_name, normalized_key, grade, sizes, quantity, rate, rate_unit, currency, status, confidence, notes)
            VALUES
              (${t.organization_id}, ${vendor.id}, ${n.rawName}, ${n.normalizedKey},
               ${grade}, ${sizes}, ${quantity}, ${parsedRate.rate}, ${parsedRate.rateUnit}, ${parsedRate.currency},
               'ai_draft', 0.5, 'Backfilled from lead facts (pre collect-mode)')
            ON CONFLICT (vendor_id, normalized_key) DO UPDATE SET
              grade = coalesce(vendor_offerings.grade, EXCLUDED.grade),
              sizes = coalesce(vendor_offerings.sizes, EXCLUDED.sizes),
              quantity = coalesce(vendor_offerings.quantity, EXCLUDED.quantity),
              rate = coalesce(vendor_offerings.rate, EXCLUDED.rate),
              rate_unit = coalesce(vendor_offerings.rate_unit, EXCLUDED.rate_unit),
              currency = coalesce(vendor_offerings.currency, EXCLUDED.currency),
              updated_at = now()`;
        }
      }
    }
    console.log(`\n${execute ? 'Wrote' : 'Would write'}: ${vendorsTouched} vendor profile(s), ${offeringsWritten} offering(s).`);
    console.log(`Skipped ${skippedGeneric} generic value(s) (category/colour words only).`);
    if (skippedTemplate.length) {
      console.log(`Skipped ${skippedTemplate.length} value(s) that match an active broadcast template offer (likely copied from the ad, not the vendor's supply):`);
      for (const s of skippedTemplate.slice(0, 40)) console.log(`    ${s}`);
      if (skippedTemplate.length > 40) console.log(`    … +${skippedTemplate.length - 40} more`);
    }
    if (!execute) console.log('\nRe-run with --execute to write.');
    else console.log('\nThe backend links and embeds new offerings on its own within a few minutes (or run POST /vendors/reindex).');
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
