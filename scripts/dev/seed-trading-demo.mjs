#!/usr/bin/env node
/**
 * LOCAL-ONLY demo data for the Trading desk (QA + tutorial videos).
 *
 *   node --env-file=backend/.env scripts/dev/seed-trading-demo.mjs
 *
 * Seeds the local test org ("Local Test Factory") with a believable Kishangarh / Makrana / Udaipur
 * stone-trade story: trading settings, 2 WhatsApp numbers, customer + vendor leads with chats, vendor
 * profiles / offerings / photos, one transporter, 14 trade deals (one per stage NEW → CLOSED + LOST)
 * with items, RFQs, quotes, relay threads, negotiation rounds, approvals, events, PIs, POs, payments,
 * shipments, Stone Gyaan and 14 days of Rate Index.
 *
 * Refuses unless DATABASE_URL points at localhost / 127.0.0.1. Idempotent: every row it makes carries a
 * marker (metadata / customer_data `demo: 'trading'`, `DEMO-` document numbers, the seeded materials'
 * knowledge + rate index rows) and is deleted before inserting again.
 */
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '..', '..', 'backend', 'package.json'));
const pg = require('pg');

const ORG = process.env.TRADING_DEMO_ORG || '34281cae-42d6-4d9b-b944-2745ca3e0209';
const OWNER = '84b3100d-db6c-4eed-bf01-96d61ecb5954'; // Local Admin
const AGENT1 = '5e35b355-35e7-4867-a57d-084d63d23804'; // Test Factory One
const AGENT2 = '0a449cf2-64ce-43d7-931a-5af7aa9f8063'; // Test Sales One
const MARK = 'trading';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Run with: node --env-file=backend/.env scripts/dev/seed-trading-demo.mjs');
  process.exit(1);
}
const host = new URL(url).hostname;
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
  console.error(`Refusing to seed: DATABASE_URL host is "${host}", not localhost.`);
  process.exit(1);
}

// ── helpers ──────────────────────────────────────────────────────────────────────────────────
const NOW = Date.now();
const H = 3600_000;
const D = 24 * H;
const at = (msAgo) => new Date(NOW - msAgo);
const r2 = (x) => Math.round(x * 100) / 100;
const img = (text, bg = 'efece6', fg = '4a4a4a') =>
  `https://placehold.co/800x600/${bg}/${fg}/png?text=${encodeURIComponent(text).replace(/%20/g, '+')}`;
const PHOTO = {
  Statuario: (t = 'Statuario') => img(t, 'f3f1ec', '6b6b6b'),
  'Alaska White': (t = 'Alaska White') => img(t, 'e9e6e1', '55504a'),
  'Makrana White': (t = 'Makrana White') => img(t, 'f6f5f1', '7a7a7a'),
  Rajnagar: (t = 'Rajnagar Marble') => img(t, 'eceae4', '5f5f5f'),
  'Black Galaxy': (t = 'Black Galaxy') => img(t, '161616', 'd9c27a'),
  'Kota Stone': (t = 'Kota Stone') => img(t, '5e7468', 'f0f0f0'),
  'Torrent Brown': (t = 'Torrent Brown') => img(t, '6b4a35', 'f3e7d8'),
  'Dholpur Beige': (t = 'Dholpur Beige') => img(t, 'd9c49c', '4a3b22'),
};
const photoRef = (material, label) => ({ url: PHOTO[material](label), mediaType: 'image' });

const pool = new pg.Pool({ connectionString: url, max: 1 });
const c = await pool.connect();
const q = (sql, params = []) => c.query(sql, params);
async function ins(table, row) {
  const cols = Object.keys(row);
  const vals = cols.map((k) => {
    const v = row[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v);
    return v;
  });
  const sql = `insert into ${table} (${cols.map((k) => `"${k}"`).join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')}) returning id`;
  const r = await q(sql, vals);
  return r.rows[0]?.id;
}

// ── cleanup (marker based) ─────────────────────────────────────────────────────────────────────
const DEMO_MATERIALS = ['Statuario', 'Makrana White', 'Black Galaxy', 'Alaska White'];
/** Same as trading knowledge.util normalizeMaterial (Rate Index rows are stored by this key). */
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
async function cleanup() {
  await q(`delete from trade_deals where organization_id=$1 and metadata->>'demo'=$2`, [ORG, MARK]); // children cascade
  await q(`delete from proforma_invoices where organization_id=$1 and number like 'DEMO-PI-%'`, [ORG]);
  await q(`delete from ops_purchase_orders where organization_id=$1 and number like 'DEMO-PO-%'`, [ORG]);
  const demoLeads = (await q(`select id, conversation_id from leads where organization_id=$1 and customer_data->>'demo'=$2`, [ORG, MARK])).rows;
  const leadIds = demoLeads.map((l) => l.id);
  const convIds = demoLeads.map((l) => l.conversation_id).filter(Boolean);
  if (leadIds.length) {
    const vp = (await q(`select id from vendor_profiles where organization_id=$1 and lead_id = any($2::uuid[])`, [ORG, leadIds])).rows.map((r) => r.id);
    if (vp.length) {
      await q(`delete from vendor_media where vendor_id = any($1::uuid[])`, [vp]);
      await q(`delete from vendor_offerings where vendor_id = any($1::uuid[])`, [vp]);
      await q(`delete from vendor_profiles where id = any($1::uuid[])`, [vp]);
    }
  }
  if (convIds.length) {
    await q(`update conversations set active_lead_id=null where id = any($1::uuid[])`, [convIds]);
    await q(`delete from messages where conversation_id = any($1::uuid[])`, [convIds]);
  }
  if (leadIds.length) await q(`delete from leads where id = any($1::uuid[])`, [leadIds]);
  if (convIds.length) await q(`delete from conversations where id = any($1::uuid[])`, [convIds]);
  await q(`delete from whatsapp_instances where organization_id=$1 and metadata->>'demo'=$2`, [ORG, MARK]);
  await q(`delete from material_knowledge where organization_id=$1 and material = any($2::text[])`, [ORG, DEMO_MATERIALS]);
  // Rate Index keys are normalised (lowercase, like knowledge.util normalizeMaterial); also clear raw-cased rows.
  await q(`delete from rate_index_points where organization_id=$1 and material = any($2::text[])`, [ORG, [...DEMO_MATERIALS, ...DEMO_MATERIALS.map(norm)]]);
}

// ── data ─────────────────────────────────────────────────────────────────────────────────────
const CUSTOMERS = {
  rakesh: { name: 'Rakesh Agarwal', company: null, phone: '919829011201', city: 'Jaipur', type: 'home_owner' },
  sharma: { name: 'Anil Sharma', company: 'Sharma Builders', phone: '919810022302', city: 'Delhi', type: 'builder' },
  neha: { name: 'Ar. Neha Kapoor', company: 'Kapoor Design Studio', phone: '919825033403', city: 'Ahmedabad', type: 'architect' },
  vikram: { name: 'Vikram Patel', company: 'Patel Contractors', phone: '919824044504', city: 'Ahmedabad', type: 'contractor' },
  pooja: { name: 'Pooja Jain', company: null, phone: '919826055605', city: 'Indore', type: 'home_owner' },
  deshmukh: { name: 'Sanjay Deshmukh', company: 'Deshmukh Constructions', phone: '919822066706', city: 'Pune', type: 'builder' },
  arora: { name: 'Ar. Kunal Arora', company: 'Studio Arora', phone: '919811077807', city: 'Delhi', type: 'architect' },
  irfan: { name: 'Mohd. Irfan', company: 'Irfan Tiles & Stone Works', phone: '919828088908', city: 'Jaipur', type: 'contractor' },
};

const VENDORS = {
  balaji: {
    name: 'Mahesh Agarwal', company: 'Shree Balaji Marbles', phone: '919414101101', city: 'Kishangarh',
    offerings: [
      { name: 'Statuario', category: 'Italian Marble', grade: 'Premium', sizes: '8x5 ft avg slabs', thickness: '18mm', qty: '1200 sqft in yard', rate: 520 },
      { name: 'Alaska White', category: 'Granite', grade: 'A', sizes: '9x6 ft slabs', thickness: '18mm', qty: '4000 sqft', rate: 150 },
    ],
  },
  rathore: {
    name: 'Bhanwar Singh Rathore', company: 'Rathore Stone Impex', phone: '919414202202', city: 'Kishangarh',
    offerings: [
      { name: 'Statuario', category: 'Italian Marble', grade: 'Premium', sizes: '8x5 ft slabs', thickness: '18mm', qty: '700 sqft', rate: 545 },
      { name: 'Torrent Brown', category: 'Italian Marble', grade: 'A', sizes: '8x4 ft slabs', thickness: '18mm', qty: '1500 sqft', rate: 310 },
    ],
  },
  makrana: {
    name: 'Abdul Rashid', company: 'Makrana Marble Udyog', phone: '919414303303', city: 'Makrana',
    offerings: [{ name: 'Makrana White', category: 'Indian Marble', grade: 'Albeta', sizes: '7x4 ft slabs', thickness: '18mm', qty: '6000 sqft', rate: 185 }],
  },
  mewar: {
    name: 'Gopal Paliwal', company: 'Mewar Marble House', phone: '919414404404', city: 'Rajsamand',
    offerings: [
      { name: 'Rajnagar', category: 'Indian Marble', grade: 'A', sizes: '7x4 ft slabs', thickness: '18mm', qty: '8000 sqft', rate: 75 },
      { name: 'Rajnagar Marble Block', category: 'Indian Marble', grade: 'Block', sizes: '6x4x4 ft blocks', thickness: 'block', qty: '6 blocks', rate: 850, unit: 'cft' },
    ],
  },
  galaxy: {
    name: 'Ramesh Choudhary', company: 'Galaxy Granites', phone: '919414505505', city: 'Kishangarh',
    offerings: [
      { name: 'Black Galaxy', category: 'Granite', grade: 'A', sizes: '9x6 ft slabs', thickness: '18mm', qty: '5000 sqft', rate: 118 },
      { name: 'Alaska White', category: 'Granite', grade: 'A', sizes: '9x6 ft slabs', thickness: '18mm', qty: '2500 sqft', rate: 155 },
    ],
  },
  kota: {
    name: 'Shyam Sundar Meena', company: 'Hadoti Kota Stone', phone: '919414606606', city: 'Ramganj Mandi',
    offerings: [{ name: 'Kota Stone', category: 'Sandstone & Limestone', grade: 'Machine cut', sizes: '2x2 ft tiles', thickness: '25mm', qty: '20000 sqft', rate: 28 }],
  },
  dholpur: {
    name: 'Rajendra Tyagi', company: 'Dholpur Stone Suppliers', phone: '919414707707', city: 'Dholpur',
    offerings: [{ name: 'Dholpur Beige', category: 'Sandstone & Limestone', grade: 'A', sizes: '2x1 ft tiles', thickness: '30mm', qty: '9000 sqft', rate: 55 }],
  },
  gallery: {
    name: 'Sunil Jain', company: 'Kishangarh Italian Gallery', phone: '919414808808', city: 'Kishangarh',
    offerings: [
      { name: 'Statuario', category: 'Italian Marble', grade: 'B', sizes: '7x4 ft slabs', thickness: '16mm', qty: '400 sqft', rate: 380 },
      { name: 'Torrent Brown', category: 'Italian Marble', grade: 'A', sizes: '8x4 ft slabs', thickness: '18mm', qty: '900 sqft', rate: 295 },
      { name: 'Black Galaxy', category: 'Granite', grade: 'A', sizes: '9x6 ft slabs', thickness: '18mm', qty: '3000 sqft', rate: 125 },
    ],
  },
};
const TRANSPORTER = { name: 'Harish Kumawat', company: 'Rajasthan Roadlines', phone: '919414909909', city: 'Kishangarh' };

const SLAB = { gst: 18, hsn: '6802' };
const BLOCK = { gst: 5, hsn: '2515' };

/**
 * One deal per stage. path = stages walked from NEW (stage_change events). rates are per unit.
 */
const DEALS = [
  {
    key: 'negotiating', stage: 'NEGOTIATING', cust: 'sharma', owner: OWNER, material: 'Alaska White', category: 'default',
    qty: 2000, size: '9x6 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab', vendor: 'balaji', vendorQuoted: 150, vendorRate: 140, freight: 15, customerRate: 190,
    path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING'], ageH: 30, slaH: 1.5,
  },
  { key: 'new', stage: 'NEW', cust: 'pooja', owner: OWNER, material: 'Kota Stone', category: 'default', qty: 1500, size: '2x2 ft tiles', thicknessMm: 25, finish: 'Machine cut', form: 'tile', path: ['NEW'], ageH: 0.4, slaH: 0.5 },
  {
    key: 'sourcing', stage: 'SOURCING', cust: 'deshmukh', owner: OWNER, material: 'Black Galaxy', category: 'Granite', qty: 2400, size: '9x6 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab',
    path: ['NEW', 'SOURCING'], ageH: 2, slaH: 0.7,
  },
  {
    key: 'quotes_in', stage: 'QUOTES_IN', cust: 'neha', owner: OWNER, material: 'Statuario', category: 'Italian', qty: 600, size: '8x5 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab', budget: 570,
    path: ['NEW', 'SOURCING', 'QUOTES_IN'], ageH: 5, slaH: -0.3,
  },
  {
    key: 'offered', stage: 'OFFERED', cust: 'rakesh', owner: AGENT2, material: 'Makrana White', category: 'default', qty: 1800, size: '7x4 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab',
    vendor: 'makrana', vendorQuoted: 185, vendorRate: 185, freight: 12, customerRate: 225, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED'], ageH: 20, slaH: 20,
  },
  {
    key: 'agreed', stage: 'AGREED', cust: 'arora', owner: OWNER, material: 'Makrana White', category: 'default', qty: 3500, size: '7x4 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab',
    vendor: 'makrana', vendorQuoted: 185, vendorRate: 182, freight: 14, customerRate: 215, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING', 'AGREED'], ageH: 50, slaH: 2,
  },
  {
    key: 'pi_sent', stage: 'PI_SENT', cust: 'vikram', owner: OWNER, material: 'Dholpur Beige', category: 'default', qty: 1200, size: '2x1 ft tiles', thicknessMm: 30, finish: 'Natural', form: 'tile',
    vendor: 'dholpur', vendorQuoted: 55, vendorRate: 55, freight: 10, customerRate: 82, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT'], ageH: 70, slaH: 22,
  },
  {
    key: 'advance_paid', stage: 'ADVANCE_PAID', cust: 'irfan', owner: AGENT2, material: 'Torrent Brown', category: 'Italian', qty: 900, size: '8x4 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab',
    vendor: 'rathore', vendorQuoted: 310, vendorRate: 310, freight: 12, customerRate: 375, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT', 'ADVANCE_PAID'], ageH: 96, lastH: 1.5, slaH: 4,
  },
  {
    key: 'po_sent', stage: 'PO_SENT', cust: 'deshmukh', owner: OWNER, material: 'Rajnagar', label: 'Rajnagar Marble Block', category: 'default', qty: 420, unit: 'cft', size: '6x4x4 ft blocks (2 blocks)', form: 'block', tax: BLOCK,
    vendor: 'mewar', vendorQuoted: 870, vendorRate: 850, freight: 60, customerRate: 1000, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT', 'ADVANCE_PAID', 'PO_SENT'], ageH: 6 * 24, slaH: 18,
  },
  {
    key: 'qc_pending', stage: 'QC_PENDING', cust: 'neha', owner: OWNER, material: 'Statuario', category: 'Italian', qty: 450, size: '8x5 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab', lotNo: 'SB-2211',
    vendor: 'balaji', vendorQuoted: 520, vendorRate: 520, freight: 18, customerRate: 610, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT', 'ADVANCE_PAID', 'PO_SENT', 'QC_PENDING'], ageH: 8 * 24, slaH: 6,
  },
  {
    key: 'dispatched', stage: 'DISPATCHED', cust: 'sharma', owner: OWNER, material: 'Black Galaxy', category: 'Granite', qty: 3000, size: '9x6 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab',
    vendor: 'galaxy', vendorQuoted: 118, vendorRate: 115, freight: 14, customerRate: 150, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT', 'ADVANCE_PAID', 'PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED'], ageH: 11 * 24, slaH: 30,
  },
  {
    key: 'delivered', stage: 'DELIVERED', cust: 'pooja', owner: OWNER, material: 'Kota Stone', category: 'default', qty: 2500, size: '2x2 ft tiles', thicknessMm: 25, finish: 'Machine cut', form: 'tile',
    vendor: 'kota', vendorQuoted: 28, vendorRate: 28, freight: 9, customerRate: 52, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT', 'ADVANCE_PAID', 'PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED', 'DELIVERED'], ageH: 15 * 24, slaH: 48,
  },
  {
    key: 'closed', stage: 'CLOSED', cust: 'arora', owner: OWNER, material: 'Alaska White', category: 'default', qty: 1600, size: '9x6 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab',
    vendor: 'galaxy', vendorQuoted: 155, vendorRate: 155, freight: 15, customerRate: 200, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT', 'ADVANCE_PAID', 'PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED', 'DELIVERED', 'CLOSED'], ageH: 25 * 24,
  },
  {
    key: 'lost', stage: 'LOST', cust: 'irfan', owner: OWNER, material: 'Statuario', category: 'Italian', qty: 300, size: '8x5 ft slabs', thicknessMm: 18, finish: 'Polished', form: 'slab',
    vendor: 'balaji', vendorQuoted: 520, vendorRate: 520, freight: 18, customerRate: 595, path: ['NEW', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING', 'LOST'], ageH: 9 * 24,
    lostReason: 'Customer bought locally in Jaipur at ₹480/sqft (lower grade, 16mm). Our floor was ₹578.',
  },
];

const STAGE_REASON = {
  SOURCING: 'Not in our catalog: sourcing from vendors',
  QUOTES_IN: 'Vendor quotes received',
  OFFERED: 'Quote sent to customer',
  NEGOTIATING: 'Customer asked for a better rate',
  AGREED: 'Customer accepted the rate',
  VENDOR_RECONFIRMED: 'Vendor reconfirmed rate and stock',
  PI_SENT: 'Proforma invoice and payment link sent',
  ADVANCE_PAID: 'Advance received (Razorpay webhook verified)',
  PO_SENT: 'Purchase order sent to vendor',
  QC_PENDING: 'QC photos requested from vendor',
  QC_APPROVED: 'Customer approved QC photos',
  DISPATCHED: 'Loaded and dispatched, LR received',
  DELIVERED: 'Delivery confirmed with photos',
  CLOSED: 'Balance received, deal closed',
  LOST: 'Customer bought elsewhere',
};
const HUMAN_STAGES = new Set(['AGREED', 'PO_SENT', 'QC_APPROVED', 'CLOSED', 'LOST']);

// ── main ─────────────────────────────────────────────────────────────────────────────────────
try {
  const org = (await q(`select id from organizations where id=$1`, [ORG])).rows[0];
  if (!org) throw new Error(`Org ${ORG} not found on the local DB.`);
  await q('begin');
  await cleanup();

  // Settings (merge, keep everything else).
  const trading = {
    enabled: true,
    autonomy: 'assisted',
    stepAutonomy: { rfq: 'auto', relay: 'auto' },
    margins: [
      { category: 'default', minMarginPerUnit: 15, targetMarginPerUnit: 25, minMarginPct: 8, targetMarginPct: 12 },
      { category: 'Italian', minMarginPerUnit: 40, targetMarginPerUnit: 60, minMarginPct: 8, targetMarginPct: 12 },
      { category: 'Granite', minMarginPerUnit: 10, targetMarginPerUnit: 18, minMarginPct: 8, targetMarginPct: 12 },
    ],
    approverUserIds: [OWNER],
    traderUserIds: [OWNER, AGENT2],
  };

  // WhatsApp numbers.
  const salesId = randomUUID();
  const officialId = randomUUID();
  await ins('whatsapp_instances', {
    id: salesId, organization_id: ORG, name: 'Sales (demo)', phone_number: '919000011111', provider: 'evolution', provider_instance_id: 'demo-trading-sales',
    status: 'CONNECTED', last_connected_at: at(2 * H), last_seen_at: at(60_000), is_default: true, is_sales_number: true, purpose: 'full', metadata: { demo: MARK },
  });
  await ins('whatsapp_instances', {
    id: officialId, organization_id: ORG, name: 'Official (demo)', phone_number: '919000022222', provider: 'doubletick', provider_instance_id: 'demo-trading-official',
    status: 'CONNECTED', last_connected_at: at(3 * D), last_seen_at: at(5 * 60_000), is_default: false, is_sales_number: false, purpose: 'full', metadata: { demo: MARK },
  });
  trading.rfq = { sendMode: 'auto_top_n', topN: 4, warmInstanceId: salesId, templateInstanceId: officialId, templateName: 'vendor_rfq_v1' };

  // Leads + conversations.
  const lead = {}; // key → { id, conv }
  async function makeLead(key, p, kind, ageMs) {
    const id = randomUUID();
    const conv = randomUUID();
    await ins('conversations', {
      id: conv, organization_id: ORG, customer_phone: p.phone, assigned_user_id: kind === 'customer' ? (key === 'rakesh' || key === 'irfan' ? AGENT2 : OWNER) : OWNER,
      status: 'open', last_message_at: at(ageMs / 4), created_at: at(ageMs), origin_instance: 'demo-trading-sales', origin_channel: 'whatsapp',
    });
    await ins('leads', {
      id, organization_id: ORG, conversation_id: conv, assigned_user_id: kind === 'customer' && (key === 'rakesh' || key === 'irfan') ? AGENT2 : OWNER,
      name: p.name, phone: p.phone, company: p.company, source: 'whatsapp', priority: kind === 'customer' ? 'high' : 'medium',
      tags: kind === 'customer' ? ['trading', p.type] : ['vendor', 'trading'],
      customer_data: { demo: MARK, city: p.city, role: kind, ...(p.type ? { customerType: p.type } : {}) },
      created_at: at(ageMs), updated_at: at(ageMs / 4),
    });
    await q(`update conversations set active_lead_id=$1 where id=$2`, [id, conv]);
    lead[key] = { id, conv, ...p };
  }
  for (const [k, p] of Object.entries(CUSTOMERS)) await makeLead(k, p, 'customer', 30 * D);
  for (const [k, p] of Object.entries(VENDORS)) await makeLead(k, p, 'vendor', 120 * D);
  await makeLead('transporter', TRANSPORTER, 'vendor', 200 * D);

  let msgCount = 0;
  async function msg(key, who, content, msAgo, extra = {}) {
    const senderType = who === 'them' ? 'customer' : who === 'bot' ? 'ai' : 'user';
    await ins('messages', {
      organization_id: ORG, conversation_id: lead[key].conv, sender_type: senderType, content,
      metadata: { demo: MARK, channel: 'whatsapp', providerInstanceId: 'demo-trading-sales', messageId: `DEMO${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`, ...extra },
      created_at: at(msAgo), updated_at: at(msAgo),
    });
    msgCount++;
  }

  // Vendor profiles, offerings, media.
  const vendorProfile = {};
  let offeringCount = 0;
  let mediaCount = 0;
  for (const [k, v] of Object.entries(VENDORS)) {
    const vpId = randomUUID();
    vendorProfile[k] = vpId;
    await ins('vendor_profiles', {
      id: vpId, organization_id: ORG, lead_id: lead[k].id, company: v.company, contact_name: v.name, city: v.city, state: 'Rajasthan', country: 'India', phone: v.phone,
      vendor_kind: 'goods', status: 'active', verdict: 'goods_vendor', verdict_confidence: 0.93, verdict_reason: `Shares rates and slab photos for ${v.offerings.map((o) => o.name).join(', ')}`,
      verdict_at: at(60 * D), verdict_source: 'ai', source: 'chat', last_contact_at: at(2 * D), verified_by: OWNER, verified_at: at(50 * D),
      ai_summary: `Sells ${v.offerings.map((o) => o.name).join(', ')}; ${v.city}; rates from ₹${Math.min(...v.offerings.map((o) => o.rate))}/${v.offerings[0].unit ?? 'sqft'}.`,
      ai_categories: [...new Set(v.offerings.map((o) => o.category))], catalogue_status: 'received', catalogue_received_at: at(40 * D),
      notes: 'Demo vendor (trading desk).',
    });
    for (const o of v.offerings) {
      const offId = randomUUID();
      const base = o.name.replace(/ Block$/, '').replace(/^Rajnagar Marble$/, 'Rajnagar');
      const photo = PHOTO[base] ? PHOTO[base](`${o.name} ${o.thickness}`) : img(o.name);
      await ins('vendor_offerings', {
        id: offId, organization_id: ORG, vendor_id: vpId, raw_name: o.name, normalized_key: o.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
        category_label: o.category, grade: o.grade, sizes: o.sizes, thickness: o.thickness, quantity: o.qty, rate: o.rate, rate_unit: o.unit ?? 'sqft', currency: 'INR',
        notes: `${o.grade} grade, ${o.sizes}. Ex-${v.city}, GST extra.`, media_refs: [{ url: photo, mediaType: 'image' }], confidence: 0.9, status: 'confirmed',
        reviewed_by: OWNER, reviewed_at: at(30 * D), quoted_at: at(5 * D), source: 'chat',
        evidence: [{ kind: 'message', excerpt: `${o.name} ${o.thickness} ${o.rate}/${o.unit ?? 'sqft'} available` }],
      });
      offeringCount++;
      for (let i = 1; i <= 2; i++) {
        await ins('vendor_media', {
          organization_id: ORG, vendor_id: vpId, offering_id: offId, url: PHOTO[base] ? PHOTO[base](`${o.name} - photo ${i}`) : img(`${o.name} ${i}`),
          mime_type: 'image/png', width: 800, height: 600, source: 'chat', product_name: o.name, caption: `${o.name} ${o.thickness}, ${o.sizes}`, label_status: 'edited', created_by: OWNER,
        });
        mediaCount++;
      }
    }
  }
  await ins('vendor_profiles', {
    organization_id: ORG, lead_id: lead.transporter.id, company: TRANSPORTER.company, contact_name: TRANSPORTER.name, city: TRANSPORTER.city, state: 'Rajasthan', country: 'India',
    phone: TRANSPORTER.phone, vendor_kind: 'service', status: 'active', verdict: 'service_vendor', verdict_confidence: 0.9, verdict_source: 'ai', verdict_at: at(90 * D), source: 'chat',
    ai_summary: 'Truck transport from Kishangarh to Delhi, Gujarat, MP and Maharashtra.', notes: 'Demo transporter (trading desk).',
  });

  // Vendor chats (generic history).
  for (const [k, v] of Object.entries(VENDORS)) {
    const o = v.offerings[0];
    await msg(k, 'them', `Namaste ji, ${v.company} ${v.city} se. ${o.name} ${o.thickness} available hai, rate ${o.rate}/${o.unit ?? 'sqft'} + GST. Photos bhej raha hoon.`, 20 * D);
    await msg(k, 'them', '[Image]', 20 * D - 60_000, { mediaType: 'image', mediaUrl: PHOTO[o.name.replace(/ Block$/, '')]?.() ?? img(o.name) });
    await msg(k, 'us', 'Thank you ji, rates noted. Requirement aate hi message karenge.', 20 * D - 30 * 60_000);
  }
  await msg('transporter', 'them', 'Kishangarh se Delhi 22 ft truck ₹38,000, Ahmedabad ₹42,000. Loading same day.', 15 * D);

  // Settings write.
  await q(
    `update organizations set settings = jsonb_set(jsonb_set(coalesce(settings,'{}'::jsonb), '{trading}', coalesce(settings->'trading','{}'::jsonb) || $2::jsonb), '{tradingOps}',
       coalesce(settings->'tradingOps','{}'::jsonb) || $3::jsonb), updated_at=now() where id=$1`,
    [ORG, JSON.stringify(trading), JSON.stringify({ transporterLeadIds: [lead.transporter.id] })],
  );

  // Deal numbers: after any non-demo deal.
  const maxNo = (await q(`select coalesce(max(deal_no),0) n from trade_deals where organization_id=$1`, [ORG])).rows[0].n;
  let nextNo = Math.max(200, Number(maxNo)) + 1;

  const counts = { rfqs: 0, quotes: 0, relay: 0, rounds: 0, approvals: 0, events: 0, shipments: 0, payments: 0, proformas: 0, pos: 0, items: 0 };
  const dealIds = {};
  const policy = (cat) => trading.margins.find((m) => m.category === cat) ?? trading.margins[0];

  async function event(dealId, kind, msAgo, o = {}) {
    await ins('trade_deal_events', {
      organization_id: ORG, deal_id: dealId, kind, from_stage: o.from ?? null, to_stage: o.to ?? null, actor: o.actor ?? 'bot', actor_user_id: o.actor === 'human' ? (o.user ?? OWNER) : null,
      reason: o.reason ?? null, data: o.data ?? {}, at: at(msAgo),
    });
    counts.events++;
  }
  async function approval(dealId, o) {
    await ins('trade_approvals', {
      organization_id: ORG, deal_id: dealId, trigger: o.trigger, context_line: o.line, payload: o.payload ?? {}, status: o.status ?? 'pending', counter_value: o.counter ?? null,
      notified_message_id: `DEMOAPPR${counts.approvals + 1}`, decided_by_id: o.status && o.status !== 'pending' ? OWNER : null, decided_via: o.status && o.status !== 'pending' ? 'whatsapp' : null,
      decided_at: o.decidedAgo != null ? at(o.decidedAgo) : null, decision_note: o.note ?? null, created_at: at(o.ago ?? H),
    });
    counts.approvals++;
  }

  for (const d of DEALS) {
    const c0 = lead[d.cust];
    const tax = d.tax ?? SLAB;
    const unit = d.unit ?? 'sqft';
    const label = d.label ?? d.material;
    const created = d.ageH * H;
    const hasRates = d.customerRate != null;
    const landed = hasRates ? d.vendorRate + d.freight : null;
    const marginRate = hasRates ? d.customerRate - landed : null;
    const marginPct = hasRates ? r2((marginRate / landed) * 100) : null;
    const total = hasRates ? r2(d.qty * d.customerRate) : null;
    const grand = hasRates ? Math.round(total * (1 + tax.gst / 100)) : null;
    const advance = hasRates ? Math.round(grand * 0.5) : null;
    const idx = d.path.length - 1;
    const reached = (s) => d.path.includes(s);
    const dealId = randomUUID();
    dealIds[d.key] = dealId;
    const dealNo = nextNo++;
    const itemId = randomUUID();
    const custPhoto = photoRef(d.material, `${label} (customer photo)`);

    await ins('trade_deals', {
      id: dealId, organization_id: ORG, deal_no: dealNo, customer_lead_id: c0.id, customer_conversation_id: c0.conv, source: d.key === 'po_sent' ? 'indiamart' : 'chat',
      requirement: { material: label, size: d.size, thickness: d.thicknessMm ? `${d.thicknessMm}mm` : undefined, finish: d.finish, qty: d.qty, unit, city: c0.city, budget: d.budget, timeline: 'Within 2 weeks', notes: d.form === 'block' ? 'Blocks for own gang-saw cutting' : undefined },
      stage: d.stage, autonomy: 'assisted', owner_user_id: d.owner,
      chosen_vendor_lead_id: d.vendor && reached('OFFERED') ? lead[d.vendor].id : null,
      unit, qty: d.qty, customer_rate: hasRates && reached('OFFERED') ? d.customerRate : null, vendor_rate: hasRates && reached('OFFERED') ? d.vendorRate : null,
      freight_rate: hasRates && reached('OFFERED') ? d.freight : null, other_cost_rate: hasRates && reached('OFFERED') ? 0 : null,
      margin_rate: hasRates && reached('OFFERED') ? marginRate : null, margin_pct: hasRates && reached('OFFERED') ? marginPct : null, total_value: hasRates && reached('OFFERED') ? total : null,
      gst_pct: tax.gst, hsn_code: tax.hsn,
      customer_advance_received: reached('ADVANCE_PAID') ? (d.stage === 'CLOSED' ? grand : advance) : 0,
      vendor_advance_paid: 0, message_cost: r2(0.8 + idx * 0.65),
      quote_valid_till: d.stage === 'OFFERED' ? new Date(NOW + 28 * H) : null,
      lost_reason: d.lostReason ?? null,
      sla_due_at: d.slaH != null && !['CLOSED', 'LOST'].includes(d.stage) ? new Date(NOW + d.slaH * H) : null,
      metadata: { demo: MARK, category: d.category, ...(d.key === 'pi_sent' ? { dispatchDate: new Date(NOW + 4 * D).toISOString().slice(0, 10) } : {}), ...(d.key === 'qc_pending' ? { qcSentAt: at(5 * H).toISOString(), qcThicknessMm: 18 } : {}) },
      created_at: at(created), updated_at: at(d.lastH != null ? d.lastH * H : Math.min(created, 2 * H) / 2),
    });

    await ins('trade_deal_items', {
      id: itemId, organization_id: ORG, deal_id: dealId, photos: [custPhoto], material_guess: label,
      spec: { size: d.size, thicknessMm: d.thicknessMm, thicknessToleranceMm: d.thicknessMm ? 1 : undefined, finish: d.finish, form: d.form, lotNo: d.lotNo, resinAllowed: d.category === 'Italian', breakagePct: 2 },
      qty: d.qty, unit, hsn_code: tax.hsn, gst_pct: tax.gst, catalog_match: d.key === 'new' ? 'weak' : 'none', created_at: at(created),
    });
    counts.items++;

    // Timeline: stage changes spread from creation to "now - lastH".
    const endAgo = d.lastH != null ? d.lastH * H : Math.max(created * 0.08, 10 * 60_000);
    const step = idx > 0 ? (created - endAgo) / idx : 0;
    const stageAgo = (s) => created - step * d.path.indexOf(s);
    await event(dealId, 'stage_change', created, { to: 'NEW', reason: `Customer sent a photo of ${label} on WhatsApp; not in catalog`, data: { photo: custPhoto.url } });
    for (let i = 1; i <= idx; i++) {
      const s = d.path[i];
      const human = HUMAN_STAGES.has(s) || (d.key === 'agreed' && s === 'AGREED');
      await event(dealId, 'stage_change', stageAgo(s), {
        from: d.path[i - 1], to: s, actor: human ? 'human' : 'bot', user: d.owner,
        reason: s === 'LOST' ? d.lostReason : STAGE_REASON[s], data: s === 'ADVANCE_PAID' ? { amount: advance } : {},
      });
    }

    // Customer chat.
    const cc = d.cust;
    await msg(cc, 'them', '[Image]', created + 60_000, { mediaType: 'image', mediaUrl: custPhoto.url });
    await msg(cc, 'them', `Ye ${label} chahiye, ${d.qty} ${unit}, ${c0.city} delivery. Rate kya padega?`, created);
    await msg(cc, 'bot', `Thank you! ${label} for ${d.qty} ${unit} noted. We are checking availability and the best rate for ${c0.city}; we will share a quote shortly.`, created - 2 * 60_000);

    // Sourcing: RFQs and quotes.
    const vendorKeys = (() => {
      if (d.key === 'new') return [];
      const offering = Object.entries(VENDORS).filter(([, v]) => v.offerings.some((o) => o.name === label || o.name === d.material)).map(([k]) => k);
      const list = d.vendor ? [d.vendor, ...offering.filter((k) => k !== d.vendor)] : offering;
      if (d.key === 'sourcing') list.push('rathore');
      return [...new Set(list)].slice(0, 4);
    })();
    const sourcingAgo = reached('SOURCING') ? stageAgo('SOURCING') : null;
    let chosenQuoteId = null;
    for (const [i, vk] of vendorKeys.entries()) {
      const v = VENDORS[vk];
      const off = v.offerings.find((o) => o.name === label || o.name === d.material);
      const rfqId = randomUUID();
      const sentAgo = sourcingAgo - (i + 1) * 90_000;
      const replied = d.key === 'sourcing' ? i < 2 : i < 3 && off;
      const status = d.key === 'sourcing' ? (i < 2 ? 'replied' : 'sent') : replied ? 'replied' : 'no_reply';
      const rfqText = `Namaste ji. Requirement: ${label}, ${d.size}${d.thicknessMm ? `, ${d.thicknessMm}mm` : ''}, ${d.finish ?? ''}, ${d.qty} ${unit}. Please share best rate, stock and photos. Delivery ${c0.city}.`;
      await ins('trade_rfqs', {
        id: rfqId, organization_id: ORG, deal_id: dealId, deal_item_id: itemId, vendor_lead_id: lead[vk].id, vendor_conversation_id: lead[vk].conv, wave: 1,
        rank_score: r2(0.92 - i * 0.11), rank_reasons: { offering: 1, photo: r2(0.9 - i * 0.1), history: r2(0.8 - i * 0.15), recency: 0.7 }, channel: i === 3 ? 'template' : 'warm',
        from_instance_id: i === 3 ? officialId : salesId, status, message_text: rfqText, message_id: `DEMORFQ${counts.rfqs + 1}`,
        sent_at: at(sentAgo), replied_at: status === 'replied' ? at(sentAgo - (20 + i * 10) * 60_000) : null, reminder_count: status === 'no_reply' ? 1 : 0, created_at: at(sentAgo),
      });
      counts.rfqs++;
      await msg(vk, 'bot', rfqText, sentAgo);
      await event(dealId, 'rfq_sent', sentAgo, { reason: `RFQ sent to ${v.company}`, data: { vendorLeadId: lead[vk].id, channel: i === 3 ? 'template' : 'warm' } });
      if (status !== 'replied' || !off) continue;

      // Quote.
      const isChosen = vk === d.vendor;
      let rate = isChosen ? d.vendorQuoted : off.rate;
      if (d.key === 'quotes_in') rate = [520, 545, 380][i];
      const freight = d.freight ?? (d.category === 'Granite' ? 14 : d.category === 'Italian' ? 18 : 12);
      const flags = d.key === 'quotes_in' ? [[], ['watermark'], ['unusual_rate', 'low_photo_match']][i] : [];
      const photoMatch = d.key === 'quotes_in' ? [91, 87, 64][i] : r2(92 - i * 4);
      const replyAgo = sentAgo - (20 + i * 10) * 60_000;
      const rawText = `${off.name} ${off.thickness} ${rate}/${off.unit ?? 'sqft'} + GST, stock ${off.qty}, ${off.sizes}. Ex-${v.city}.`;
      const qId = randomUUID();
      await ins('trade_vendor_quotes', {
        id: qId, organization_id: ORG, deal_id: dealId, deal_item_id: itemId, rfq_id: rfqId, vendor_lead_id: lead[vk].id,
        raw_rate: rate, raw_unit: `per ${off.unit ?? 'sqft'}`, rate, unit, stock_qty: parseFloat(off.qty) || d.qty * 1.5, size: off.sizes, thickness_mm: parseFloat(off.thickness) || null,
        finish: d.finish ?? 'Polished', lot_no: isChosen ? (d.lotNo ?? `${vk.slice(0, 2).toUpperCase()}-${2200 + dealNo}`) : null,
        photos: [{ url: PHOTO[d.material](`${off.name} - ${v.company.split(' ')[0]} lot`), mediaType: 'image' }, { url: PHOTO[d.material](`${off.name} - slab close-up`), mediaType: 'image' }],
        valid_till: new Date(NOW + 2 * D), freight_rate: freight, landed_rate: rate + freight, photo_match_pct: photoMatch, raw_text: rawText,
        parse_confidence: flags.includes('unusual_rate') ? 0.71 : 0.94, flags, is_confirmed: isChosen && reached('VENDOR_RECONFIRMED'), is_final: isChosen && reached('AGREED'),
        created_at: at(replyAgo),
      });
      counts.quotes++;
      if (isChosen) chosenQuoteId = qId;
      if (d.key === 'quotes_in' && i === 0) chosenQuoteId = qId;
      await msg(vk, 'them', `${rate} rate lagega ji, ${off.qty} stock hai. ${off.sizes}. Photos bhej diye.`, replyAgo);
      await msg(vk, 'them', '[Image]', replyAgo - 30_000, { mediaType: 'image', mediaUrl: PHOTO[d.material](`${off.name} lot photo`) });
      await event(dealId, 'quote_in', replyAgo, { reason: `${v.company} quoted ₹${rate}/${unit}`, data: { vendorLeadId: lead[vk].id, rate, flags } });
    }
    if (chosenQuoteId && (reached('OFFERED') || d.key === 'quotes_in')) {
      await q(`update trade_deals set chosen_quote_id=$1 where id=$2`, [reached('OFFERED') ? chosenQuoteId : null, dealId]);
      await q(`update trade_deal_items set chosen_quote_id=$1 where id=$2`, [reached('OFFERED') ? chosenQuoteId : null, itemId]);
    }

    // Offer to customer.
    if (reached('OFFERED') && hasRates) {
      const offAgo = stageAgo('OFFERED');
      const firstQuote = d.key === 'negotiating' ? 190 : d.key === 'lost' ? 620 : d.key === 'agreed' ? 222 : d.key === 'advance_paid' ? 385 : d.customerRate;
      await msg(cc, 'bot', `${label}, ${d.size}${d.thicknessMm ? `, ${d.thicknessMm}mm` : ''}: ₹${firstQuote}/${unit} + ${tax.gst}% GST, delivered ${c0.city}. Valid for 48 hours. Shall I book it?`, offAgo);
      await event(dealId, 'offer', offAgo, { reason: `Quote ₹${firstQuote}/${unit} sent to customer`, data: { rate: firstQuote, landed: landed } });
    }

    // Payments / documents.
    let proformaId = null;
    if (reached('PI_SENT') && hasRates) {
      proformaId = randomUUID();
      const issue = at(stageAgo('PI_SENT'));
      const taxAmt = Math.round(total * tax.gst / 100);
      await ins('proforma_invoices', {
        id: proformaId, organization_id: ORG, lead_id: c0.id, kind: 'proforma', number: `DEMO-PI-${dealNo}`, status: 'sent', currency: 'INR',
        issue_date: issue.toISOString().slice(0, 10), valid_until: new Date(issue.getTime() + 7 * D).toISOString().slice(0, 10),
        data: {
          buyer: { name: c0.company ?? c0.name, phone: c0.phone, address: c0.city, country: 'India' }, blocks: {}, poRef: `Deal #${dealNo}`,
          items: [{ id: randomUUID(), description: `${label} ${d.size}${d.thicknessMm ? ` ${d.thicknessMm}mm` : ''} ${d.finish ?? ''}`.trim(), hsn: tax.hsn, qty: d.qty, unit, rate: d.customerRate, taxRatePct: tax.gst }],
          charges: [], notes: `Deal #${dealNo}`, terms: { advancePct: 50, tolerancePct: 3, deliveryDays: 7, validityDays: 7 },
        },
        totals: { itemsSubtotal: total, discountTotal: 0, chargesTotal: 0, taxableValue: total, taxLines: [{ label: `IGST ${tax.gst}%`, ratePct: tax.gst, amount: taxAmt }], taxTotal: taxAmt, roundOff: r2(grand - total - taxAmt), grandTotal: grand },
        grand_total: grand, received_total: reached('ADVANCE_PAID') ? (d.stage === 'CLOSED' ? grand : advance) : 0, sent_at: issue, created_by: d.owner, created_at: issue, updated_at: issue,
      });
      counts.proformas++;
      await q(`update trade_deals set proforma_id=$1 where id=$2`, [proformaId, dealId]);
      const paid = reached('ADVANCE_PAID');
      await ins('trade_payments', {
        organization_id: ORG, deal_id: dealId, proforma_id: proformaId, kind: 'advance', provider: 'razorpay', provider_link_id: `plink_DEMO${dealNo}A`, short_url: `https://rzp.io/i/demo${dealNo}a`,
        amount: advance, amount_paid: paid ? advance : 0, status: paid ? 'paid' : 'created', last_event_id: paid ? `evt_DEMO${dealNo}A` : null, paid_at: paid ? at(stageAgo('ADVANCE_PAID')) : null, created_at: issue,
      });
      counts.payments++;
      await msg(cc, 'bot', `Proforma invoice DEMO-PI-${dealNo}: total ₹${grand.toLocaleString('en-IN')}. Advance 50%: ₹${advance.toLocaleString('en-IN')}. Pay here: https://rzp.io/i/demo${dealNo}a`, stageAgo('PI_SENT'));
      await event(dealId, 'payment', stageAgo('PI_SENT') - 60_000, { reason: 'Payment link created', data: { amount: advance, proformaId } });
      if (paid) {
        await msg(cc, 'them', 'Advance pay kar diya hai, check kar lo.', stageAgo('ADVANCE_PAID') + 5 * 60_000);
        await event(dealId, 'payment', stageAgo('ADVANCE_PAID') + 60_000, { reason: `Advance ₹${advance.toLocaleString('en-IN')} paid (Razorpay)`, data: { amount: advance } });
      }
      if (d.stage === 'CLOSED') {
        await ins('trade_payments', {
          organization_id: ORG, deal_id: dealId, proforma_id: proformaId, kind: 'balance', provider: 'razorpay', provider_link_id: `plink_DEMO${dealNo}B`, short_url: `https://rzp.io/i/demo${dealNo}b`,
          amount: grand - advance, amount_paid: grand - advance, status: 'paid', last_event_id: `evt_DEMO${dealNo}B`, paid_at: at(stageAgo('CLOSED') + H), created_at: at(stageAgo('DELIVERED')),
        });
        counts.payments++;
      }
    }
    if (reached('PO_SENT')) {
      const v = VENDORS[d.vendor];
      const poId = randomUUID();
      await ins('ops_purchase_orders', {
        id: poId, organization_id: ORG, number: `DEMO-PO-${dealNo}`, vendor_name: v.company, vendor_phone: v.phone, status: d.stage === 'CLOSED' || d.stage === 'DELIVERED' ? 'received' : 'approved',
        note: `Deal #${dealNo} · ${label} ${d.qty} ${unit} @ ₹${d.vendorRate} · QC photos before loading · Payment: after QC approval`.slice(0, 500),
        expected_on: new Date(NOW - stageAgo('PO_SENT') + 4 * D).toISOString().slice(0, 10), created_by: OWNER, approved_by: OWNER, approved_at: at(stageAgo('PO_SENT')), created_at: at(stageAgo('PO_SENT')),
      });
      counts.pos++;
      await q(`update trade_deals set purchase_order_id=$1 where id=$2`, [poId, dealId]);
      await msg(d.vendor, 'us', `PO DEMO-PO-${dealNo}: ${label} ${d.qty} ${unit} @ ₹${d.vendorRate}. Please send QC photos as per our protocol before loading.`, stageAgo('PO_SENT'));
      await event(dealId, 'po', stageAgo('PO_SENT') + 60_000, { actor: 'human', reason: `PO DEMO-PO-${dealNo} approved and sent`, data: { purchaseOrderId: poId } });
    }

    // Shipment.
    if (reached('QC_PENDING')) {
      const dispatched = reached('DISPATCHED');
      const delivered = reached('DELIVERED');
      const qcPhotos = [1, 2, 3, 4].map((n) => ({ url: PHOTO[d.material](`QC slab ${n} - numbered, daylight`), mediaType: 'image' }));
      const dispAgo = dispatched ? stageAgo('DISPATCHED') : null;
      const tracking = dispatched
        ? [
            { at: at(dispAgo).toISOString(), note: 'Loaded at Kishangarh, LR issued' },
            { at: at(dispAgo - 10 * H).toISOString(), note: 'Crossed Shahpura toll' },
            { at: at(dispAgo - 22 * H).toISOString(), note: d.stage === 'DISPATCHED' ? `Near ${c0.city}, ETA tomorrow 11 am` : `Reached ${c0.city}` },
          ]
        : [];
      await ins('trade_shipments', {
        organization_id: ORG, deal_id: dealId, status: delivered ? 'delivered' : dispatched ? 'dispatched' : 'qc_sent', qc_photos: qcPhotos, qc_match_pct: d.stage === 'QC_PENDING' ? 88 : 93,
        qc_checklist: d.stage === 'QC_PENDING' ? { numberedSlabs: true, tapeOnEdge: true, daylight: true, fullLot: false, referenceCard: false } : { numberedSlabs: true, tapeOnEdge: true, daylight: true, fullLot: true, referenceCard: true },
        customer_qc_ok_at: reached('QC_APPROVED') ? at(stageAgo('QC_APPROVED')) : null,
        transporter_name: dispatched ? TRANSPORTER.company : null, transport_rate: dispatched ? r2(d.freight * d.qty) : null,
        lr_no: dispatched ? `RRL/KSG/${4100 + dealNo}` : null, vehicle_no: dispatched ? ['RJ01GB4521', 'RJ36GA7788', 'RJ01GC1190'][dealNo % 3] : null, driver_phone: dispatched ? '919000033333' : null,
        eway_bill_no: dispatched ? `3410${dealNo}88${dealNo}21` : null, tracking, dispatched_at: dispatched ? at(dispAgo) : null,
        delivered_at: delivered ? at(stageAgo('DELIVERED')) : null,
        delivery_photos: delivered ? [{ url: PHOTO[d.material](`Delivered at site - ${c0.city}`), mediaType: 'image' }] : [], breakage_qty: delivered ? (d.key === 'delivered' ? 18 : 0) : null,
        created_at: at(stageAgo('QC_PENDING')),
      });
      counts.shipments++;
      await msg(d.vendor, 'them', '[Image]', stageAgo('QC_PENDING') - 3 * H, { mediaType: 'image', mediaUrl: qcPhotos[0].url });
      await event(dealId, 'qc', stageAgo('QC_PENDING') - 3 * H, { reason: `QC photos received (${qcPhotos.length}), photo match ${d.stage === 'QC_PENDING' ? 88 : 93}%`, data: { matchPct: d.stage === 'QC_PENDING' ? 88 : 93 } });
      if (dispatched) {
        await msg(cc, 'bot', `Your ${label} is dispatched. LR RRL/KSG/${4100 + dealNo}, vehicle ${['RJ01GB4521', 'RJ36GA7788', 'RJ01GC1190'][dealNo % 3]}. We will share live updates.`, dispAgo);
        await event(dealId, 'dispatch', dispAgo - 60_000, { reason: `Dispatched via ${TRANSPORTER.company}`, data: { lrNo: `RRL/KSG/${4100 + dealNo}` } });
      }
    }
  }

  // ── Negotiation (worked example) on the NEGOTIATING deal ──
  const neg = dealIds.negotiating;
  const N = DEALS[0];
  const negStart = N.ageH * H * 0.4;
  const rounds = [
    { side: 'customer', roundNo: 1, theirOffer: 170, ourCounter: null, action: 'wait_vendor', reason: 'Customer ₹170 is below our floor ₹180 (vendor ₹150 + freight ₹15 + min margin ₹15); asking the vendor for a better rate first', ago: negStart },
    { side: 'vendor', roundNo: 1, vendor: 'balaji', theirOffer: 150, ourCounter: 135, action: 'counter', reason: 'Asked vendor ₹135 for 2000 sqft (volume order, quick payment after QC)', ago: negStart - 10 * 60_000 },
    { side: 'vendor', roundNo: 2, vendor: 'balaji', theirOffer: 140, ourCounter: null, action: 'accept', reason: 'Vendor final ₹140; landed now ₹155', ago: negStart - 55 * 60_000 },
    { side: 'customer', roundNo: 2, theirOffer: 170, ourCounter: 178, action: 'counter', reason: 'Counter ₹178 (margin ₹23 at landed ₹155)', ago: negStart - 60 * 60_000 },
    { side: 'customer', roundNo: 3, theirOffer: 175, ourCounter: null, action: 'approval', reason: 'Customer ₹175: margin ₹20 is above min ₹15 but below target ₹25; accepting needs owner OK (assisted)', ago: negStart - 2 * H },
  ];
  for (const r of rounds) {
    await ins('trade_negotiation_rounds', {
      organization_id: ORG, deal_id: neg, side: r.side, round_no: r.roundNo, vendor_lead_id: r.vendor ? lead[r.vendor].id : null, their_offer: r.theirOffer, our_counter: r.ourCounter, action: r.action, reason: r.reason,
      packages: r.action === 'counter' && r.side === 'customer' ? [{ rate: 178, advancePct: 50, deliveryDays: 7, qty: 2000 }, { rate: 174, advancePct: 100, deliveryDays: 7, qty: 2000 }] : [],
      at: at(r.ago),
    });
    counts.rounds++;
  }
  await q(`update trade_deals set vendor_rate=140, margin_rate=20, margin_pct=$2, customer_rate=175, total_value=350000 where id=$1`, [neg, r2((20 / 155) * 100)]);
  await msg('sharma', 'them', 'Rate thoda zyada hai bhai, 170 karo to abhi final.', negStart + 60_000);
  await msg('sharma', 'bot', 'Let me check with our yard for the best possible rate for 2000 sqft. I will get back in a few minutes.', negStart);
  await msg('balaji', 'bot', 'For 2000 sqft Alaska White, can you do ₹135? Quick lifting and payment after QC.', negStart - 10 * 60_000);
  await msg('balaji', 'them', '135 nahi hoga ji, 140 final. Material ekdum fresh lot hai.', negStart - 55 * 60_000);
  await msg('sharma', 'bot', 'Best we can do is ₹178/sqft delivered Delhi for 2000 sqft (₹174 with full advance). Shall I book it?', negStart - 60 * 60_000);
  await msg('sharma', 'them', '175 final karo, kal advance bhej dunga.', negStart - 2 * H);
  await event(neg, 'note', negStart - 2 * H + 60_000, { reason: 'Customer offered ₹175; waiting for owner OK to accept', data: { offer: 175 } });

  // ── Relay threads ──
  async function relay(key, o) {
    await ins('trade_relay_threads', {
      organization_id: ORG, deal_id: dealIds[key], vendor_lead_id: o.vendor ? lead[o.vendor].id : null, customer_message_id: `DEMOCQ${counts.relay + 1}`, vendor_message_id: o.vendorQuestion ? `DEMOVQ${counts.relay + 1}` : null,
      question: o.q, vendor_question: o.vendorQuestion ?? null, answer: o.a ?? null, answered_by: o.by ?? null, status: o.status, reminder_count: o.reminders ?? 0, asked_at: at(o.ago), answered_at: o.a ? at(o.ago - 15 * 60_000) : null,
    });
    counts.relay++;
    await event(dealIds[key], 'relay', o.ago, { reason: o.a ? `Customer question answered (${o.by})` : 'Customer question sent to vendor', data: { question: o.q } });
  }
  await relay('offered', { q: 'Makrana me yellow patches to nahi aate? Kitchen floor ke liye theek hai?', a: 'Makrana White (Albeta) can show light natural veins; it does not yellow when polished and sealed. For kitchens, seal it and wipe spills fast.', by: 'bot_kb', status: 'answered', ago: 14 * H });
  await relay('offered', { q: 'Slab size me 8 ft length milegi?', vendor: 'makrana', vendorQuestion: 'Customer asks: are 8 ft length slabs available in this lot?', status: 'open', ago: 40 * 60_000 });
  await relay('negotiating', { q: '18mm me tolerance kitna hai? Kuch slab 16mm to nahi niklenge?', vendor: 'balaji', vendorQuestion: 'What is the thickness tolerance for the 18mm Alaska White lot?', a: '18mm ±1mm, all slabs calibrated. No 16mm pieces in this lot.', by: 'vendor', status: 'answered', ago: 20 * H });
  await relay('qc_pending', { q: 'Book-match ho sakta hai living room wall ke liye?', vendor: 'balaji', vendorQuestion: 'Can 4 slabs be book-matched from this lot for a feature wall?', a: 'Yes, 4 consecutive slabs SB-2211/7 to /10 can be book-matched.', by: 'vendor', status: 'answered', ago: 6 * D });
  await relay('lost', { q: 'Statuario me crack fill (resin) hota hai kya?', a: 'Most Statuario slabs are resin-backed with a net for strength; that is normal for Italian marble. Deep cracks are rejected at QC.', by: 'bot_kb', status: 'answered', ago: 8 * D });

  // ── Approvals ──
  const pq = policy('Italian');
  await approval(dealIds.quotes_in, {
    trigger: 'low_margin', ago: 25 * 60_000,
    line: `Deal #${(await q('select deal_no from trade_deals where id=$1', [dealIds.quotes_in])).rows[0].deal_no} · Statuario 600 sqft · customer ₹570, vendor ₹520, freight ₹18 → margin ₹32 (min ₹${pq.minMarginPerUnit}). Approve? Reply: OK / NO / counter 580`,
    payload: { kind: 'send_customer_quote', dealId: dealIds.quotes_in, rate: 570 },
  });
  const dn = async (k) => (await q('select deal_no from trade_deals where id=$1', [dealIds[k]])).rows[0].deal_no;
  await approval(neg, {
    trigger: 'assisted_send', ago: 2 * H - 60_000,
    line: `Deal #${await dn('negotiating')} · Alaska White 2000 sqft · customer ₹175, vendor ₹140, freight ₹15 → margin ₹20 (min ₹15). Approve? Reply: OK / NO / counter 178`,
    payload: { kind: 'send_counter', dealId: neg, side: 'customer', action: 'accept', rate: 175 },
  });
  await approval(dealIds.agreed, {
    trigger: 'high_value', ago: 50 * 60_000,
    line: `Deal #${await dn('agreed')} · Makrana White 3500 sqft · customer ₹215, vendor ₹182, freight ₹14 → margin ₹19 · value ₹7,52,500 (limit ₹2,00,000). Approve? Reply: OK / NO / counter 218`,
    payload: { kind: 'close_deal', dealId: dealIds.agreed },
  });
  await approval(dealIds.advance_paid, {
    trigger: 'first_vendor_deal', ago: 80 * 60_000,
    line: `Deal #${await dn('advance_paid')} · Torrent Brown 900 sqft · first deal with this vendor · vendor ₹310, freight ₹12, customer ₹375 → margin ₹53. Send PO? Reply: OK / NO`,
    payload: { kind: 'send_po', dealId: dealIds.advance_paid },
  });
  await approval(dealIds.closed, {
    trigger: 'high_value', status: 'approved', ago: 22 * D, decidedAgo: 22 * D - 20 * 60_000, note: 'OK',
    line: `Deal #${await dn('closed')} · Alaska White 1600 sqft · customer ₹200, vendor ₹155, freight ₹15 → margin ₹30 · value ₹3,20,000 (limit ₹2,00,000). Approve? Reply: OK / NO / counter 205`,
    payload: { kind: 'close_deal', dealId: dealIds.closed },
  });
  await approval(dealIds.delivered, {
    trigger: 'low_margin', status: 'countered', counter: 52, ago: 13 * D, decidedAgo: 13 * D - 30 * 60_000, note: 'counter 52',
    line: `Deal #${await dn('delivered')} · Kota Stone 2500 sqft · customer ₹49, vendor ₹28, freight ₹9 → margin ₹12 (min ₹15). Approve? Reply: OK / NO / counter 52`,
    payload: { kind: 'send_counter', dealId: dealIds.delivered, side: 'customer', action: 'counter', rate: 49 },
  });
  await approval(dealIds.lost, {
    trigger: 'low_margin', status: 'rejected', ago: 7 * D, decidedAgo: 7 * D - 45 * 60_000, note: 'NO - Italian below ₹40 margin not allowed',
    line: `Deal #${await dn('lost')} · Statuario 300 sqft · customer ₹560, vendor ₹520, freight ₹18 → margin ₹22 (min ₹40). Approve? Reply: OK / NO / counter 578`,
    payload: { kind: 'send_counter', dealId: dealIds.lost, side: 'customer', action: 'accept', rate: 560 },
  });
  for (const [k, ago] of [['quotes_in', 25 * 60_000], ['negotiating', 2 * H - 60_000], ['agreed', 50 * 60_000], ['advance_paid', 80 * 60_000]]) {
    await event(dealIds[k], 'approval', ago, { reason: 'Approval requested from owner on WhatsApp' });
  }
  for (const [k, ago, r] of [['closed', 22 * D - 20 * 60_000, 'Owner approved (OK)'], ['delivered', 13 * D - 30 * 60_000, 'Owner countered ₹52'], ['lost', 7 * D - 45 * 60_000, 'Owner rejected (NO)']]) {
    await event(dealIds[k], 'approval', ago, { actor: 'human', reason: r });
  }

  // ── Stone Gyaan ──
  const KB = [
    {
      material: 'Statuario', aliases: ['Statuario marble', 'Statuario Venato', 'Italian white'], category: 'Italian', usage: 'Feature walls, living room floors, vanity tops, book-matched panels.',
      thickness: ['16mm', '18mm', '20mm'], finishes: ['Polished', 'Honed', 'Leather'], pros: 'Bright white with bold grey veins; premium look; book-match possible.',
      cons: 'Soft and porous; etches with lemon/vinegar; costly; usually resin-backed.', care: 'Seal every 12 months; pH-neutral cleaner; wipe acidic spills at once.',
      faq: [
        { q: 'Is Statuario good for kitchen counters?', a: 'It works but etches with acids; most buyers use it on floors and walls and pick granite or quartz for counters.', approved: true, source: 'owner' },
        { q: 'Why is there a net behind the slab?', a: 'Italian slabs are resin-backed with a fibre net for strength in transport. It is normal.', approved: true, source: 'relay' },
        { q: 'Statuario vs Carrara?', a: 'Statuario is whiter with bolder veins and costs more; Carrara is greyer with fine veins.', approved: false, source: 'ai' },
      ],
    },
    {
      material: 'Makrana White', aliases: ['Makrana', 'Albeta', 'Dungri', 'Makrana Albeta'], category: 'Indian Marble', usage: 'Flooring, temples, staircases, inlay work.',
      thickness: ['16mm', '18mm', '20mm'], finishes: ['Polished', 'Honed'], pros: 'Very low porosity, does not yellow, lasts generations (Taj Mahal stone).',
      cons: 'Higher price than other Indian whites; slab sizes smaller than Italian.', care: 'Mop with plain water; polish every few years; avoid acid cleaners.',
      faq: [
        { q: 'Does Makrana marble turn yellow?', a: 'Genuine Makrana Albeta does not yellow when kept clean and sealed.', approved: true, source: 'owner' },
        { q: 'Difference between Albeta and Dungri?', a: 'Albeta is the purest white with few veins; Dungri has more grey veins and costs less.', approved: true, source: 'relay' },
      ],
    },
    {
      material: 'Black Galaxy', aliases: ['Black Galaxy granite', 'Star Galaxy'], category: 'Granite', usage: 'Kitchen counters, staircases, elevation cladding.',
      thickness: ['16mm', '18mm', '20mm', '30mm'], finishes: ['Polished', 'Leather', 'Flamed'], pros: 'Very hard, scratch and stain resistant; golden specks shine when polished.',
      cons: 'Shows water marks and fingerprints on polished finish; heavy.', care: 'Wipe with a soft cloth; no sealing needed for most uses.',
      faq: [
        { q: 'Is Black Galaxy good for kitchen tops?', a: 'Yes, it is one of the best granites for kitchen counters: hard and stain resistant.', approved: true, source: 'owner' },
        { q: 'Are the golden specks real?', a: 'Yes, they are natural bronzite crystals in the stone, not paint.', approved: true, source: 'relay' },
      ],
    },
  ];
  for (const k of KB) {
    await ins('material_knowledge', {
      organization_id: ORG, material: k.material, aliases: k.aliases, category: k.category, usage: k.usage, thickness_options: k.thickness, finishes: k.finishes, pros: k.pros, cons: k.cons, care: k.care,
      faq: k.faq, approved: true, created_at: at(45 * D), updated_at: at(3 * D),
    });
  }

  // ── Rate Index: 14 days × 3 materials × 2 cities, plus the all-cities row ('') the lookup falls back to ──
  const RI = { Statuario: 535, 'Makrana White': 190, 'Black Galaxy': 120 };
  let riCount = 0;
  for (const [m, base] of Object.entries(RI)) {
    for (const [ci, city] of ['kishangarh', 'jaipur', ''].entries()) {
      for (let day = 13; day >= 0; day--) {
        const drift = Math.sin((day + ci) / 2.5) * base * 0.025 + (13 - day) * base * 0.002;
        const med = Math.round(base * (1 + ci * 0.04) + drift);
        const spread = Math.round(base * 0.08);
        const dayStr = new Date(NOW - day * D).toISOString().slice(0, 10);
        await ins('rate_index_points', {
          organization_id: ORG, material: norm(m), city, day: dayStr, unit: 'sqft', min_rate: med - spread, median_rate: med, max_rate: med + spread + Math.round(spread * 0.3),
          sample_count: (city ? 3 : 9) + ((day * 7 + ci * 3 + m.length) % 6), sources: ['vendor_quote', 'group_post'],
        });
        riCount++;
      }
    }
  }

  await q('commit');

  // ── summary ──
  const tables = ['trade_deals', 'trade_deal_items', 'trade_rfqs', 'trade_vendor_quotes', 'trade_relay_threads', 'trade_negotiation_rounds', 'trade_approvals', 'trade_deal_events', 'trade_shipments', 'trade_payments', 'material_knowledge', 'rate_index_points'];
  console.log('Seeded trading demo for org', ORG);
  for (const t of tables) {
    const r = await q(`select count(*)::int n from ${t} where organization_id=$1`, [ORG]);
    console.log(`  ${t.padEnd(26)} ${r.rows[0].n}`);
  }
  console.log(`  leads (demo)               ${Object.keys(lead).length}  messages ${msgCount}  offerings ${offeringCount}  vendor_media ${mediaCount}  rate index rows ${riCount}`);
  const st = await q(`select stage, deal_no, id from trade_deals where organization_id=$1 and metadata->>'demo'=$2 order by deal_no`, [ORG, MARK]);
  for (const r of st.rows) console.log(`  #${r.deal_no} ${r.stage.padEnd(13)} ${r.id}`);
} catch (e) {
  await q('rollback').catch(() => {});
  console.error('Seed failed:', e.message);
  process.exitCode = 1;
} finally {
  c.release();
  await pool.end();
}
