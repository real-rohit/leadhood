/**
 * Group action "Add vendor products" (vendor_intake): pure helpers (docs/vendors/contracts.md §4.7).
 *
 * A team member posts a vendor's photos, products / rates and the vendor's phone number in a group set
 * to this action. The draft flow of GroupActionService collects the messages; these helpers describe
 * the fields for the AI, turn its answer into a payload and write the bot's English one-liners.
 */
import { normalizeOfferingName, parseOfferedRate } from '../vendors/vendor-offering-name.util.js';
import { phoneFromText } from './group-packing-capture.service.js';

export interface VendorIntakeOffering {
  name: string;
  grade?: string | null;
  sizes?: string | null;
  thickness?: string | null;
  quantity?: string | null;
  rate?: string | null;
  rateUnit?: string | null;
  currency?: string | null;
  notes?: string | null;
}

/** draft.payload of a vendor_intake draft (also kept in group_action_runs.result.payload). */
export interface VendorIntakePayload {
  /** As written ("+971501234567", "98290 12345"); foreign numbers keep their "+". */
  vendorPhone: string;
  company: string | null;
  contactName: string | null;
  city: string | null;
  offerings: VendorIntakeOffering[];
  /** Website / catalogue links in the messages (http/https, not wa.me), at most 2. */
  links: string[];
}

export const VENDOR_INTAKE_MAX_OFFERINGS = 30;
export const VENDOR_INTAKE_MAX_LINKS = 2;

/** Structured fields the AI fills (readDraft: string values only). */
export const VENDOR_READ_FIELDS: Record<string, string> = {
  vendorPhone:
    "The VENDOR's (supplier's) phone number exactly as written in the messages or shown on a photo (visiting card, letterhead), with its country code when given. Empty when no vendor number is given. Never the team member's own number.",
  company: "The vendor's company / firm / shop name, else empty.",
  contactName: "The vendor's contact person, else empty.",
  city: "The vendor's city / town, else empty.",
  offeringsJson:
    'JSON array, one object per product the vendor sells: {"name": product name as written, "grade": "", "sizes": "", "thickness": "", "quantity": "", "rate": number or text as written (e.g. "120"), "rateUnit": "sqft | sqm | ton | piece | box | kg …", "currency": "INR | USD | …", "notes": ""}. Only what is written or shown on a photo (labels, price lists). "[]" when no product is named.',
  skip:
    '"yes" ONLY when these messages are plain team chat with no vendor details at all (no phone, no product, no photo). Otherwise "no".',
};

export const VENDOR_READ_SYSTEM =
  "You read WhatsApp posts from a company's team (Hindi / Hinglish / English) about a VENDOR (a supplier who sells to the company): the vendor's phone, name, city and the products they offer with rates. Output only what is written or shown — never guess. Answer in English field values exactly as written.";

const str = (v: unknown, max = 255): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

function parseJsonArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    const m = raw.match(/\[[\s\S]*\]/);
    if (!m) return [];
    try {
      const v = JSON.parse(m[0]);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
}

/** Digits of a phone (keeps a leading "+"), "" when fewer than 10 digits. */
export function cleanVendorPhone(raw: unknown): string {
  const s = String(raw ?? '').trim();
  const plus = s.startsWith('+');
  const digits = s.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return '';
  return plus ? `+${digits}` : digits;
}

/** Website / catalogue links in the texts (http/https), not WhatsApp links, deduped, at most 2. */
export function linksFromTexts(texts: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of texts) {
    for (const m of String(t || '').matchAll(/https?:\/\/[^\s<>"')]+/gi)) {
      const url = m[0].replace(/[.,;:!?]+$/, '');
      let host = '';
      try {
        host = new URL(url).hostname.toLowerCase();
      } catch {
        continue;
      }
      if (/(^|\.)wa\.me$|(^|\.)whatsapp\.com$|(^|\.)chat\.whatsapp\.com$/.test(host)) continue;
      if (seen.has(url)) continue;
      seen.add(url);
      out.push(url);
      if (out.length >= VENDOR_INTAKE_MAX_LINKS) return out;
    }
  }
  return out;
}

/**
 * First phone number in the team's texts: "+971 50 123 4567", "919829012345", "98290 12345",
 * "98290-12345". Rates ("₹120"), sizes ("600x600") and short numbers are not phones (10-15 digits only).
 */
export function vendorPhoneFromTexts(texts: string[]): string {
  for (const t of texts) {
    for (const m of String(t || '').matchAll(/(?<![\d.])\+?\d[\d\s-]{8,18}\d(?![\d.])/g)) {
      const phone = cleanVendorPhone(m[0].replace(/[\s-]+/g, ''));
      if (phone) return phone;
    }
  }
  return cleanVendorPhone(phoneFromText(texts.join('\n')) || '');
}

export function normalizeOfferings(raw: unknown): VendorIntakeOffering[] {
  const out: VendorIntakeOffering[] = [];
  const seen = new Set<string>();
  for (const item of parseJsonArray(raw)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const name = str(o.name ?? o.rawName, 200);
    const key = normalizeOfferingName(name)?.normalizedKey;
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      grade: str(o.grade, 64),
      sizes: str(o.sizes, 1000),
      thickness: str(o.thickness, 128),
      quantity: str(o.quantity, 1000),
      rate: str(o.rate, 64),
      rateUnit: str(o.rateUnit, 32),
      currency: str(o.currency, 8),
      notes: str(o.notes, 2000),
    });
    if (out.length >= VENDOR_INTAKE_MAX_OFFERINGS) break;
  }
  return out;
}

/** The AI's answer + the draft texts → payload. The phone falls back to the first number in the texts. */
export function buildVendorPayload(
  res: Record<string, string> | null | undefined,
  texts: string[],
  previous?: Partial<VendorIntakePayload> | null,
): VendorIntakePayload {
  const r = res || {};
  const fallbackPhone = vendorPhoneFromTexts(texts);
  const offerings = normalizeOfferings(r.offeringsJson);
  return {
    vendorPhone: cleanVendorPhone(r.vendorPhone) || fallbackPhone || cleanVendorPhone(previous?.vendorPhone) || '',
    company: str(r.company) ?? previous?.company ?? null,
    contactName: str(r.contactName) ?? previous?.contactName ?? null,
    city: str(r.city) ?? previous?.city ?? null,
    offerings: offerings.length ? offerings : previous?.offerings ?? [],
    links: linksFromTexts(texts),
  };
}

/**
 * Open market group (senderIsVendor): the poster is the vendor. Prompt line added to the AI read.
 */
export const SENDER_IS_VENDOR_HINT =
  'This is an open market buying-selling group. The SENDER of these messages is the vendor, posting their own stock: their own WhatsApp number is the vendor phone unless another vendor number is written in the messages (leave vendorPhone empty then, unless that other number is written). Buying posts ("required", "need", "wanted", "looking for") and greetings / festival wishes / good-morning images are not stock: skip = "yes".';

/** A WhatsApp push name that is only a number ("+91 98290…") or the fallback "Ji" is no name. */
function isRealSenderName(name: string | null | undefined): boolean {
  const s = String(name ?? '').trim();
  if (!s || /^ji$/i.test(s)) return false;
  return /\p{L}/u.test(s);
}

/**
 * senderIsVendor: fill an empty vendor phone with the poster's full WhatsApp number (more than 10
 * digits → "+" + digits, so foreign numbers keep their country code) and an empty contact name
 * with the poster's name. A number or contact written in the post wins.
 */
export function applySenderAsVendor(
  payload: VendorIntakePayload,
  sender: { phone?: string | null; name?: string | null },
): VendorIntakePayload {
  const out = { ...payload };
  if (!out.vendorPhone) {
    const digits = String(sender.phone ?? '').split('@')[0].replace(/\D/g, '');
    out.vendorPhone = cleanVendorPhone(digits.length > 10 ? `+${digits}` : digits);
  }
  if (!out.contactName && isRealSenderName(sender.name)) {
    out.contactName = str(sender.name);
  }
  return out;
}

/** "₹120 / sqft", "120 USD / sqm", "" when no rate. */
export function rateText(o: VendorIntakeOffering): string {
  if (!o.rate) return '';
  const parsed = parseOfferedRate(o.rate);
  const value = parsed.rate !== null ? String(parsed.rate) : o.rate;
  const currency = (o.currency || parsed.currency || '').toUpperCase();
  const unit = o.rateUnit || parsed.rateUnit;
  const money = currency === 'INR' || !currency ? `₹${value}` : `${value} ${currency}`;
  return unit ? `${money} / ${unit}` : money;
}

export function offeringLine(o: VendorIntakeOffering): string {
  const details = [o.grade, o.thickness, o.sizes, o.quantity].filter(Boolean).join(', ');
  const rate = rateText(o);
  return `• ${o.name}${details ? ` (${details})` : ''}${rate ? ` — ${rate}` : ''}`;
}

export function vendorDisplayName(p: Pick<VendorIntakePayload, 'company' | 'contactName' | 'vendorPhone'>): string {
  return p.company || p.contactName || (p.vendorPhone ? `+${p.vendorPhone.replace(/^\+/, '')}` : 'this vendor');
}

/** Confirm-mode summary (English). */
export function vendorSummaryText(
  p: VendorIntakePayload,
  counts: { photos: number; pdfs: number },
): string {
  const head = [vendorDisplayName(p), p.vendorPhone ? `(${p.vendorPhone})` : '', p.city ? `· ${p.city}` : '']
    .filter(Boolean)
    .join(' ');
  const lines = [`🏭 Vendor: ${head}`];
  if (p.contactName && p.company) lines.push(`Contact: ${p.contactName}`);
  if (p.offerings.length) {
    lines.push(`Products (${p.offerings.length}):`);
    for (const o of p.offerings.slice(0, 15)) lines.push(offeringLine(o));
    if (p.offerings.length > 15) lines.push(`…and ${p.offerings.length - 15} more`);
  }
  const extras = [
    counts.photos ? `${counts.photos} photo${counts.photos === 1 ? '' : 's'}` : '',
    counts.pdfs ? `${counts.pdfs} catalogue PDF${counts.pdfs === 1 ? '' : 's'}` : '',
    p.links.length ? `${p.links.length} link${p.links.length === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  if (extras.length) lines.push(`Files: ${extras.join(' · ')}`);
  return lines.join('\n');
}

export const VENDOR_CONFIRM_HINT = 'Reply ✅ to save, ❌ to cancel, or send the correct details.';
export const VENDOR_CHANGE_HINT = 'Reply ✅ to apply or ❌ to keep it as it is.';

/** The one-line reply after a save ("Saved 3 products and 5 photos for Rolex Marbles."). */
export function vendorSavedText(
  name: string,
  counts: { products: number; photos: number; catalogues: number; created: boolean; skippedExisting?: boolean },
): string {
  const parts = [
    `${counts.products} product${counts.products === 1 ? '' : 's'}`,
    `${counts.photos} photo${counts.photos === 1 ? '' : 's'}`,
  ];
  const tail = counts.catalogues
    ? ` Reading ${counts.catalogues} catalogue${counts.catalogues === 1 ? '' : 's'}.`
    : '';
  const skipped = counts.skippedExisting
    ? ' This number is already saved as a customer, so a separate vendor contact was made.'
    : '';
  return `✅ Saved ${parts.join(' and ')} for ${name}${counts.created ? ' (new vendor)' : ''}.${tail}${skipped}`;
}

/** AI system text for posts a vendor makes in their OWN group (silent group: we are only a member). */
export const VENDOR_SILENT_READ_SYSTEM =
  "You read WhatsApp posts that a VENDOR (a manufacturer / wholesaler) makes in their own group to sell to resellers (Hindi / Hinglish / English): their products with rates, sizes, SKU / model / design numbers. The poster IS the vendor. Product lines like \"1no-350, 2no-421\" or \"D-12 ₹450\" are separate products of the post (name them with the post's item, e.g. \"Velvet poshak no. 1\"). Output only what is written or shown — never guess. Answer in English field values exactly as written.";

/**
 * Silent group outcome: the poster is the vendor, so their own number (and the group name for the
 * company) fill what the post leaves out. Never a question — a post with nothing to keep is ignored.
 */
export function silentVendorOutcome(
  payload: VendorIntakePayload,
  counts: { photos: number; pdfs: number },
  senderPhone: string,
  groupSubject: string | null,
  skip?: string | null,
): { payload: Record<string, unknown>; summary: string } | { ignore: true } {
  const own = String(senderPhone || '').replace(/\D/g, '');
  const filled: VendorIntakePayload = {
    ...payload,
    vendorPhone: payload.vendorPhone || cleanVendorPhone(own.length === 10 ? `91${own}` : own),
    company: payload.company || (groupSubject ? groupSubject.slice(0, 255) : null),
  };
  const hasContent = filled.offerings.length > 0 || counts.photos > 0 || counts.pdfs > 0 || filled.links.length > 0;
  const chat = String(skip || '').trim().toLowerCase() === 'yes' && !filled.offerings.length && !counts.photos && !counts.pdfs;
  if (!filled.vendorPhone || !hasContent || chat) return { ignore: true };
  return { payload: filled as unknown as Record<string, unknown>, summary: vendorSummaryText(filled, counts) };
}

/** What is still missing, as one English question (null = nothing). */
export function vendorQuestion(
  senderName: string,
  p: VendorIntakePayload,
  counts: { photos: number; pdfs: number },
): string | null {
  if (!p.vendorPhone) return `${senderName}, what is this vendor's phone number?`;
  if (!p.offerings.length && !counts.photos && !counts.pdfs && !p.links.length) {
    return `${senderName}, what does this vendor sell? Send the products with rates, photos or a catalogue.`;
  }
  return null;
}
