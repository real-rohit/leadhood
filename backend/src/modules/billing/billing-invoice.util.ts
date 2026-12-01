import type { InvoiceParty } from '../../core/database/schema/billing_invoices.js';
import { GST_STATES, isIntraState, validateGstin } from '../documents/proforma-calc.util.js';
import { GST_RATE } from './billing-plans.js';

/**
 * GST tax invoices for Leadhood's own payments (plans, custom plans, AI top-ups).
 * Pure helpers: seller details, tax split, numbering, amount in words and the invoice HTML.
 */

/** Leadhood's legal entity, the same as the website's legal pages (LegalPage.tsx LEGAL_ENTITY). */
export const INVOICE_SELLER: InvoiceParty = {
  name: 'STONE EXPERT',
  address: 'Khasra No 458, 241/10, Makrana Road, Khatoli, Kalidungri, Kishangarh, Ajmer, Rajasthan 305801, India',
  gstin: '08AFJFS3254C1Z1',
  stateCode: '08',
  email: 'billing@ventaiq.si',
};

/**
 * SAC for the subscription (software as a service). 998314 is the default many Indian SaaS
 * sellers use; set INVOICE_SAC to change it after the owner's CA confirms.
 */
export function invoiceSac(): string {
  const v = String(process.env.INVOICE_SAC || '').trim();
  return /^\d{4,8}$/.test(v) ? v : '998314';
}

export type InvoiceTax = {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  intraState: boolean;
  placeOfSupply: string;
};

/**
 * Split a charged amount (GST included, as Razorpay charged it) into taxable value + GST.
 * Same state as the seller → CGST 9% + SGST 9%; another state → IGST 18%. When the buyer's state
 * is unknown, the place of supply is the seller's state (CGST + SGST).
 */
export function splitGst(totalPaise: number, buyerStateCode?: string | null, sellerStateCode = INVOICE_SELLER.stateCode): InvoiceTax {
  const total = Math.max(0, Math.round(totalPaise));
  const taxable = Math.round(total / (1 + GST_RATE));
  const tax = total - taxable;
  const placeOfSupply = normalizeState(buyerStateCode) ?? normalizeState(sellerStateCode) ?? '08';
  const intraState = isIntraState(sellerStateCode, placeOfSupply);
  const cgst = intraState ? Math.floor(tax / 2) : 0;
  return {
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: intraState ? tax - cgst : 0,
    igstPaise: intraState ? 0 : tax,
    totalPaise: total,
    intraState,
    placeOfSupply,
  };
}

/** A US dollar payment from outside India: the whole amount is the invoice value, no GST lines. */
export function exportTax(totalMinor: number): InvoiceTax {
  const total = Math.max(0, Math.round(totalMinor));
  return { taxablePaise: total, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: total, intraState: false, placeOfSupply: '' };
}

/**
 * The line an export invoice carries about GST. The exact wording depends on how the seller files
 * exports (with or without a Letter of Undertaking): set INVOICE_EXPORT_NOTE once the CA confirms.
 */
export function invoiceExportNote(): string {
  const v = String(process.env.INVOICE_EXPORT_NOTE || '').trim().slice(0, 300);
  return v || 'Export of services: place of supply is outside India. No GST is charged on this invoice.';
}

export function normalizeState(code?: string | null): string | null {
  const c = String(code ?? '').trim();
  if (!/^\d{1,2}$/.test(c)) return null;
  const p = c.padStart(2, '0');
  return GST_STATES[p] ? p : null;
}

/** Indian financial year (April to March, India time): 2026-27. */
export function financialYear(at: Date = new Date()): string {
  const ist = new Date(at.getTime() + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function invoiceNumber(fy: string, seq: number): string {
  return `VIQ/${fy}/${String(seq).padStart(4, '0')}`;
}

/** Buyer details the workspace saved in Plan & Billing → Billing details. */
export type BillingDetails = {
  legalName?: string | null;
  gstin?: string | null;
  address?: string | null;
  stateCode?: string | null;
  email?: string | null;
};

/** Clean what the owner typed; returns an error text for a wrong GSTIN or email. */
export function cleanBillingDetails(input: BillingDetails): { details: BillingDetails; error?: string } {
  const s = (v: unknown, max: number) => {
    const t = String(v ?? '').trim().slice(0, max);
    return t || null;
  };
  const gstin = s(input.gstin, 15)?.toUpperCase() ?? null;
  if (gstin) {
    const check = validateGstin(gstin);
    if (!check.valid) return { details: {}, error: 'This GSTIN is not valid. Check the 15 characters.' };
  }
  const email = s(input.email, 200)?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { details: {}, error: 'This email is not valid.' };
  const stateCode = gstin ? gstin.slice(0, 2) : normalizeState(input.stateCode);
  return {
    details: { legalName: s(input.legalName, 200), gstin, address: s(input.address, 500), stateCode, email },
  };
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below100(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}
function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? below100(r) : ''].filter(Boolean).join(' ');
}

/** "Eight Thousand Two Hundred Fifty Nine Rupees and Eighty Two Paise Only" (Indian system). */
export function rupeesInWords(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const p = Math.round(paise % 100);
  const parts: string[] = [];
  let n = rupees;
  const crore = Math.floor(n / 1e7);
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  n %= 1e5;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${below1000(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (n) parts.push(below1000(n));
  const words = parts.length ? parts.join(' ') : 'Zero';
  return `${words} Rupees${p ? ` and ${below100(p)} Paise` : ''} Only`;
}

/** "One Hundred US Dollars and Fifty Cents Only" (thousands, not lakhs). */
export function dollarsInWords(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const c = Math.round(cents % 100);
  const parts: string[] = [];
  let n = dollars;
  const million = Math.floor(n / 1e6);
  n %= 1e6;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (million) parts.push(`${below1000(million)} Million`);
  if (thousand) parts.push(`${below1000(thousand)} Thousand`);
  if (n) parts.push(below1000(n));
  const words = parts.length ? parts.join(' ') : 'Zero';
  return `${words} US Dollars${c ? ` and ${below100(c)} Cents` : ''} Only`;
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const stateName = (code?: string | null) => {
  const c = normalizeState(code);
  return c ? `${GST_STATES[c]} (${c})` : '';
};

export type InvoiceView = {
  number: string;
  issuedAt: Date;
  description: string;
  sac: string;
  paymentId: string;
  /** Missing = INR. USD = export invoice without GST lines. */
  currency?: 'INR' | 'USD';
  seller: InvoiceParty;
  buyer: InvoiceParty;
  tax: InvoiceTax;
};

/** A4 tax invoice HTML (printed to PDF with htmlToPdf). Plain colors: this is a printed document. */
export function renderInvoiceHtml(v: InvoiceView): string {
  const t = v.tax;
  const usd = v.currency === 'USD';
  const money = (minor: number) =>
    usd ? `$${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : inr(minor);
  const date = v.issuedAt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const party = (p: InvoiceParty, seller = false) =>
    [
      `<strong>${esc(p.name)}</strong>`,
      p.address ? esc(p.address) : '',
      p.stateCode && (!usd || seller) ? `State: ${esc(stateName(p.stateCode))}` : '',
      // A buyer outside India has no GSTIN: the line is left out on an export invoice.
      p.gstin ? `GSTIN: ${esc(p.gstin)}` : usd && !seller ? '' : 'GSTIN: Unregistered',
      p.email ? esc(p.email) : '',
    ]
      .filter(Boolean)
      .join('<br>');
  const taxRows = usd
    ? ''
    : t.intraState
    ? `<tr><td>CGST 9%</td><td class="r">${inr(t.cgstPaise)}</td></tr><tr><td>SGST 9%</td><td class="r">${inr(t.sgstPaise)}</td></tr>`
    : `<tr><td>IGST 18%</td><td class="r">${inr(t.igstPaise)}</td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: #1f2937; margin: 32px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .muted { color: #6b7280; }
  .row { display: flex; justify-content: space-between; gap: 24px; margin-top: 20px; }
  .box { flex: 1; border: 1px solid #d1d5db; border-radius: 6px; padding: 12px; line-height: 1.5; }
  table { width: 100%; border-collapse: collapse; margin-top: 20px; }
  th, td { border: 1px solid #d1d5db; padding: 8px; text-align: left; vertical-align: top; }
  th { background: #f3f4f6; }
  .r { text-align: right; }
  .totals { width: 45%; margin-left: auto; }
  .grand td { font-weight: bold; font-size: 14px; }
  .foot { margin-top: 28px; font-size: 11px; line-height: 1.5; }
</style></head><body>
  <div class="row" style="margin-top:0;align-items:flex-start">
    <div><h1>${usd ? 'Invoice' : 'Tax Invoice'}</h1><div class="muted">Leadhood subscription${usd ? ' (export of services)' : ''}</div></div>
    <div class="r">Invoice no. <strong>${esc(v.number)}</strong><br>Date: ${esc(date)}<br>${usd ? 'Currency: US dollars (USD)' : `Place of supply: ${esc(stateName(t.placeOfSupply))}`}</div>
  </div>
  <div class="row">
    <div class="box"><div class="muted">Seller</div>${party(v.seller, true)}</div>
    <div class="box"><div class="muted">Bill to</div>${party(v.buyer)}</div>
  </div>
  <table>
    <thead><tr><th>Description</th><th>SAC</th><th class="r">${usd ? 'Amount' : 'Taxable value'}</th></tr></thead>
    <tbody><tr><td>${esc(v.description)}</td><td>${esc(v.sac)}</td><td class="r">${money(t.taxablePaise)}</td></tr></tbody>
  </table>
  <table class="totals">
    ${usd ? '' : `<tr><td>Taxable value</td><td class="r">${money(t.taxablePaise)}</td></tr>`}
    ${taxRows}
    <tr class="grand"><td>Total</td><td class="r">${money(t.totalPaise)}</td></tr>
  </table>
  <p><strong>Amount in words:</strong> ${esc(usd ? dollarsInWords(t.totalPaise) : rupeesInWords(t.totalPaise))}</p>
  <div class="foot muted">
    ${usd ? `${esc(invoiceExportNote())}<br>Paid online through Razorpay (payment ${esc(v.paymentId)}).` : `Paid online through Razorpay (payment ${esc(v.paymentId)}). Reverse charge: No.`}<br>
    This is a computer-generated invoice and needs no signature.
  </div>
</body></html>`;
}
