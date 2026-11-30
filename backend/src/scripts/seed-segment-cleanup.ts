/**
 * Customer-type (segment) cleanup for the Shree Ram Stone org (§10as), owner-approved 2026-09-27:
 * "if duplicate then remove, but if not duplicate and no script then add script".
 *
 * On 2026-09-07 five extra segments were added with no description and no playbook. Four duplicate
 * one of the 8 real types; their leads (prod, read-only count on 2026-09-27) are moved to that type
 * and the duplicate is DEACTIVATED — not deleted, because deleting cascades to nurture_playbooks /
 * objection_playbooks and nulls leads.segment_id:
 *   personal-use  (213 leads) → home_buyer
 *   dukandaar-hai  (83)       → reseller_dealer
 *   exporter-hai   (23)       → indian_exporter
 *   builder-hai    (18)       → builder_project
 *
 * `suplier` (150 leads) is NOT a duplicate: all 8 real descriptions say "classify them as Vendor /
 * Supplier", but no such type existed. It is relabelled "Vendor / Supplier" (slug kept, so
 * existing references still resolve) and gets a description, a script and fields. The script is a
 * DRAFT written from the other descriptions — the owner can edit it in AI Orchestration → Customer
 * Types.
 *
 * `large_project` "Large Project / Institutional Buyer" is CREATED (§10au, owner request): the
 * Builder / Project description already says to classify government / corporate / institutional
 * projects (airport, hotel, hospital, mall, township, tender, ~50,000 sqft+) as this type, but it
 * didn't exist, so those leads fell into Builder. Description, key signals, script (DRAFT) and
 * fields are written here; no phone rule.
 *
 * Home Buyer script, "final / best price" (§10be, owner request 2026-09-28): before handing off, the
 * AI now states the product's list rate (and the offer rate if there is one) instead of only
 * "ye list rate hai" with no number. Replaces that one line in the playbook text; skipped if the
 * line was already changed (by this script or by the owner in Customer Types).
 *
 * Idempotent: moves only leads still on a duplicate; never overwrites a non-empty description or
 * an existing playbook (except the one Home Buyer line above, only while it is still the original).
 *
 * Usage (from backend/):
 *   npm run seed:segment-cleanup              # dry-run
 *   npm run seed:segment-cleanup -- --execute  # writes
 */
import dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const ORG_ID = 'e062021f-560c-4bf0-84c8-b45d1fb07cba';
const execute = process.argv.includes('--execute');

export const DUPLICATE_TO_CANONICAL: Record<string, string> = {
  'personal-use': 'home_buyer',
  'dukandaar-hai': 'reseller_dealer',
  'exporter-hai': 'indian_exporter',
  'builder-hai': 'builder_project',
};

export const HOME_BUYER_SLUG = 'home_buyer';
export const HOME_BUYER_FINAL_PRICE_OLD =
  '"[Name] ji, ye list rate hai. Best rate ke liye main abhi team se connect karwati hoon."';
export const HOME_BUYER_FINAL_PRICE_NEW = `Handoff se pehle us product ka list rate number ke saath zaroor batao — product database se, ya active offer se agar offer usi product ka hai (offer ho to regular rate + offer rate dono). Rate na mile to rate mat bolo, seedha handoff.
"[Name] ji, [product] ka list rate [database rate] per sqft hai. Isse best rate ke liye main abhi team se connect karwati hoon."`;

/** The Home Buyer script with the final-price line replaced; null when there is nothing to change. */
export function patchHomeBuyerFinalPrice(script: string | null | undefined): string | null {
  if (!script || !script.includes(HOME_BUYER_FINAL_PRICE_OLD)) return null;
  return script.replace(HOME_BUYER_FINAL_PRICE_OLD, HOME_BUYER_FINAL_PRICE_NEW);
}

export const LARGE_PROJECT_SLUG = 'large_project';
const LARGE_PROJECT_LABEL = 'Large Project / Institutional Buyer';

export const LARGE_PROJECT_DESCRIPTION = `Select this segment when the chat shows a large government, corporate or institutional project that needs marble, granite or natural stone — such as an airport, hotel, hospital, mall, township, office campus, university, religious or public building, or a tender — or a single requirement of approximately 50,000 sqft and above.

Identify this segment from phrases such as: “tender”, “government project”, “PWD”, “CPWD”, “hotel project”, “hospital project”, “airport”, “mall”, “township”, “corporate office”, “campus”, “EPC contractor”, “L1 rate”, “BOQ attached”, “approved make”, “vendor registration”, “project consultant”, “PMC”, “50,000 sqft”, “1 lakh sqft” or “phase-wise supply for the project”.

The main identification signal is the scale and institutional nature of the project: a big or official project, usually with a tender, BOQ, consultant or approval process, whether the person is the owner, the EPC/main contractor, a PMC or the procurement team.

Do not select this segment for a builder or developer buying for an ordinary residential or commercial project below that scale (classify as Builder / Project), homeowners, architects or interior designers selecting for a private client, dealers buying for resale, exporters, international buyers or vendors offering material to us. If the size or nature of the project is unclear from the chat, do not guess.`;

export const LARGE_PROJECT_KEY_SIGNALS = [
  'tender',
  'government project',
  'hotel / hospital / airport / mall',
  'township',
  'EPC contractor',
  'BOQ',
  'approved make / vendor registration',
  '50,000+ sqft',
];

export const LARGE_PROJECT_SCRIPT = `Yeh bada institutional / government project hai (hotel, hospital, airport, mall, township, tender ya ~50,000 sqft+). High-value lead hai — professional aur short raho.
- Project samjho aur ye details collect karo: project ka naam aur type, location, total area (sqft), kaunsa material aur kahan lagega (flooring, cladding, staircase…), unka role (owner / EPC contractor / PMC / procurement), project stage aur supply timeline, aur tender ya BOQ hai ya nahi.
- Ek message mein ek hi sawaal poocho. Jo details woh de chuke hain, dobara mat poocho.
- Agar woh BOQ, drawing ya tender document bhejna chahe, toh bhejne ko bolo.
- Final project rate, discount ya bulk price commit mat karo — project pricing hamari senior team quantity dekh ke deti hai. Catalog wale rates sirf indicative hain, clearly bolo.
- Project ka naam, location aur area mil jaaye toh batao ki hamari senior project team BOQ ke hisaab se sample, factory visit aur project quotation ke liye contact karegi.
- Sample, factory visit aur consistent lot / phase-wise supply capability confidently mention kar sakte ho.`;

export const LARGE_PROJECT_FIELDS = [
  { key: 'projectName', label: 'Project name', type: 'string' },
  {
    key: 'projectType',
    label: 'Project type',
    type: 'enum',
    enumValues: [
      'hotel',
      'hospital',
      'airport',
      'mall',
      'township',
      'office_campus',
      'government_building',
      'religious_building',
      'other',
    ],
  },
  { key: 'projectLocation', label: 'Project location', type: 'string' },
  { key: 'totalAreaSqft', label: 'Total area (sqft)', type: 'number' },
  {
    key: 'materialRequired',
    label: 'Material and where it is used',
    type: 'string',
  },
  {
    key: 'buyerRole',
    label: 'Their role',
    type: 'enum',
    enumValues: [
      'owner',
      'epc_contractor',
      'pmc_consultant',
      'procurement',
      'architect',
      'other',
    ],
  },
  { key: 'isTender', label: 'Tender / BOQ available', type: 'boolean' },
  {
    key: 'supplyTimeline',
    label: 'Project stage / supply timeline',
    type: 'string',
  },
  { key: 'companyName', label: 'Company / organisation', type: 'string' },
];

const VENDOR_SLUG = 'suplier';
const VENDOR_LABEL = 'Vendor / Supplier';

export const VENDOR_DESCRIPTION = `Select this segment when the chat shows that the person wants to SELL or SUPPLY material or services to us — not buy from us. This includes quarry owners, block suppliers, processors, factories, traders, dealers, stockists, exporters or overseas suppliers offering marble, granite, natural stone, tiles, slabs or blocks, and service providers offering transport, logistics or other services.

Identify this segment from phrases such as: “hamare paas material hai”, “hum supply karte hain”, “humse maal lo”, “our quarry”, “we are suppliers”, “we have stock available”, “rate list bhej raha hoon”, “sample dekh lo”, “aapko supply kar sakte hain”, “we offer”, “our price is”, “we manufacture”, “party chahiye”, “buyer chahiye” or when they share their own rate list, stock photos or company profile to sell.

The main identification signal is the direction of the sale: they are offering to sell to us. Always identify who is selling to whom before selecting this segment.

Do not select this segment for anyone who wants to purchase from us — homeowners, builders, architects, fitters, dealers buying for resale, tile shops, exporters buying from us or international buyers. If the direction of the sale is unclear from the chat, do not guess.`;

export const VENDOR_SCRIPT = `Yeh vendor / supplier hai — yeh hume apna material ya service BECHNA chahta hai, humse khareedna nahi.
- Hamare products, rates, offers ya catalog pitch mat karo, aur koi quote mat do.
- Politely unka offer samjho aur ye details collect karo: firm/company ka naam, city, kaunsa material (marble / granite / tiles / blocks aur variety ka naam), quality/grade, sizes aur thickness, available quantity, unka rate (per sqft / per ton), aur photos ya video.
- Ek message mein ek hi sawaal poocho. Jo details woh pehle de chuke hain, dobara mat poocho.
- Details milne ke baad batao ki hamari purchase team review karegi aur zarurat hone par contact karegi. Koi deal, rate, order ya visit confirm mat karo.
- Agar baad mein woh khud humse kuch khareedna chahe, toh normal customer ki tarah help karo.`;

export const VENDOR_FIELDS = [
  { key: 'companyName', label: 'Company / firm name', type: 'string' },
  { key: 'companyCity', label: 'City', type: 'string' },
  {
    key: 'materialOffered',
    label: 'Material offered',
    type: 'string',
    description: 'Material and variety name',
  },
  { key: 'qualityGrade', label: 'Quality / grade', type: 'string' },
  { key: 'sizesAvailable', label: 'Sizes and thickness', type: 'string' },
  { key: 'availableQuantity', label: 'Available quantity', type: 'string' },
  {
    key: 'offeredRate',
    label: 'Their rate',
    type: 'string',
    description: 'Rate with unit, e.g. per sqft / per ton',
  },
  { key: 'photosShared', label: 'Shared photos / video', type: 'boolean' },
];

async function main() {
  const sql = postgres(dbUrl!, { max: 1 });
  console.log(`${execute ? 'EXECUTE' : 'DRY-RUN'} — org ${ORG_ID}\n`);
  try {
    const segments =
      await sql`SELECT id, slug, label, is_active, description FROM nurture_segments WHERE organization_id = ${ORG_ID}`;
    const bySlug = new Map(segments.map((s: any) => [s.slug, s]));

    await sql.begin(async (tx) => {
      for (const [dupSlug, canonicalSlug] of Object.entries(
        DUPLICATE_TO_CANONICAL,
      )) {
        const dup: any = bySlug.get(dupSlug);
        const canonical: any = bySlug.get(canonicalSlug);
        if (!dup) {
          console.log(`- ${dupSlug}: not found — skip`);
          continue;
        }
        if (!canonical) {
          console.log(
            `- ${dupSlug}: target ${canonicalSlug} NOT FOUND — skip (nothing changed)`,
          );
          continue;
        }
        const [{ n }] =
          await tx`SELECT count(*)::int AS n FROM leads WHERE segment_id = ${dup.id}`;
        console.log(
          `- ${dup.label}: ${execute ? 'moving' : 'would move'} ${n} lead(s) → ${canonical.label}; ${
            dup.is_active
              ? execute
                ? 'deactivating'
                : 'would deactivate'
              : 'already inactive'
          }`,
        );
        if (execute) {
          if (n)
            await tx`UPDATE leads SET segment_id = ${canonical.id} WHERE segment_id = ${dup.id}`;
          if (dup.is_active) {
            await tx`UPDATE nurture_segments SET is_active = false, updated_at = now() WHERE id = ${dup.id}`;
          }
        }
      }

      const homeBuyer: any = bySlug.get(HOME_BUYER_SLUG);
      const [homeBuyerPlaybook] = homeBuyer
        ? await tx`SELECT id, tone_guidance FROM segment_playbooks WHERE organization_id = ${ORG_ID} AND segment_id = ${homeBuyer.id}`
        : [];
      const patchedHomeBuyer = patchHomeBuyerFinalPrice(homeBuyerPlaybook?.tone_guidance);
      if (!homeBuyerPlaybook) {
        console.log(`- ${HOME_BUYER_SLUG}: no playbook — skip final-price line`);
      } else if (!patchedHomeBuyer) {
        console.log(`- Home Buyer: final-price line already changed — left untouched`);
      } else {
        console.log(
          `- Home Buyer: ${execute ? 'updating' : 'would update'} the final-price line (state the list rate before handoff)`,
        );
        if (execute) {
          await tx`UPDATE segment_playbooks SET tone_guidance = ${patchedHomeBuyer}, updated_at = now() WHERE id = ${homeBuyerPlaybook.id}`;
        }
      }

      const largeProject: any = bySlug.get(LARGE_PROJECT_SLUG);
      if (largeProject) {
        console.log(`- ${LARGE_PROJECT_LABEL}: EXISTS — left untouched`);
      } else {
        console.log(
          `- ${LARGE_PROJECT_LABEL}: ${execute ? 'creating' : 'would create'} type + playbook (${LARGE_PROJECT_SCRIPT.length} chars, ${LARGE_PROJECT_FIELDS.length} fields)`,
        );
        if (execute) {
          const [created] = await tx`INSERT INTO nurture_segments
            (organization_id, slug, label, description, classification_criteria, sort_order, is_active)
            VALUES (${ORG_ID}, ${LARGE_PROJECT_SLUG}, ${LARGE_PROJECT_LABEL}, ${LARGE_PROJECT_DESCRIPTION},
              ${tx.json({ keySignals: LARGE_PROJECT_KEY_SIGNALS })}, 3, true)
            RETURNING id`;
          await tx`INSERT INTO segment_playbooks (organization_id, segment_id, required_fields, tone_guidance)
            VALUES (${ORG_ID}, ${created.id}, ${tx.json(LARGE_PROJECT_FIELDS)}, ${LARGE_PROJECT_SCRIPT})`;
        }
      }

      const vendor: any = bySlug.get(VENDOR_SLUG);
      if (!vendor) {
        console.log(`- ${VENDOR_SLUG}: not found — skip`);
        return;
      }
      const setDescription = !(vendor.description || '').trim();
      console.log(
        `- ${vendor.label}: label → "${VENDOR_LABEL}"${setDescription ? ', add description' : ', description kept'}`,
      );
      if (execute) {
        await tx`UPDATE nurture_segments SET label = ${VENDOR_LABEL}, is_active = true, updated_at = now(),
          description = CASE WHEN coalesce(trim(description), '') = '' THEN ${VENDOR_DESCRIPTION} ELSE description END
          WHERE id = ${vendor.id}`;
      }
      const [playbook] =
        await tx`SELECT id FROM segment_playbooks WHERE organization_id = ${ORG_ID} AND segment_id = ${vendor.id}`;
      if (playbook) {
        console.log(`- ${VENDOR_LABEL}: playbook EXISTS — left untouched`);
      } else {
        console.log(
          `- ${VENDOR_LABEL}: ${execute ? 'creating' : 'would create'} playbook (${VENDOR_SCRIPT.length} chars, ${VENDOR_FIELDS.length} fields)`,
        );
        if (execute) {
          await tx`INSERT INTO segment_playbooks (organization_id, segment_id, required_fields, tone_guidance)
            VALUES (${ORG_ID}, ${vendor.id}, ${tx.json(VENDOR_FIELDS)}, ${VENDOR_SCRIPT})`;
        }
      }
    });
  } finally {
    await sql.end();
  }
  if (!execute) console.log('\nRe-run with --execute to apply.');
}

if (
  require.main === module ||
  process.argv[1]?.includes('seed-segment-cleanup')
) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
