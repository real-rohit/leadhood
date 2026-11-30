import type {
  PackingTotals,
  ProformaData,
  ProformaSnapshot,
  ProformaTotals,
} from './document.types.js';
import {
  fillTerms,
  formatMoney,
  formatQty,
  lineAmounts,
  packingUnitsFor,
  stateLabel,
  termVariables,
} from './proforma-calc.util.js';

export const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const br = (v: unknown) => esc(v).replace(/\r?\n/g, '<br/>');

const dmy = (iso?: string | null) => {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return d && m && y ? `${d}-${m}-${y}` : String(iso);
};

export interface RenderInput {
  number: string | null;
  status: string;
  issueDate: string | null;
  validUntil: string | null;
  data: ProformaData;
  totals: ProformaTotals | PackingTotals | null;
  snapshot: ProformaSnapshot;
  logoUrl?: string | null;
  signatureUrl?: string | null;
  /** PI number a packing list belongs to. */
  sourceNumber?: string | null;
}

const CSS = `
*{box-sizing:border-box}body{font-family:Helvetica,Arial,sans-serif;font-size:10.5px;color:#1d1d1b;margin:0}
.page{padding:0}h1{font-size:18px;margin:0}.muted{color:#5f5e5a}.small{font-size:9px}
.head{display:flex;gap:14px;align-items:flex-start;border-bottom:2px solid #1d1d1b;padding-bottom:8px}
.head img{max-height:56px;max-width:140px;object-fit:contain}.head .co{flex:1}
.title{text-align:center;margin:10px 0 2px;font-size:15px;font-weight:700;letter-spacing:1px}
.sub{text-align:center;margin-bottom:8px}
table{width:100%;border-collapse:collapse}td,th{border:1px solid #b9b7af;padding:4px 5px;vertical-align:top;overflow-wrap:anywhere;word-break:break-word}
img{max-width:100%}.head .co,.box{min-width:0;overflow-wrap:anywhere}
th{background:#efeee9;text-align:left;font-weight:600}.r{text-align:right}.c{text-align:center}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}.box{border:1px solid #b9b7af;padding:6px}
.box h4{margin:0 0 4px;font-size:10px;text-transform:uppercase;color:#5f5e5a}
.meta td{border:none;padding:1px 4px}.tot td{border:none;padding:2px 5px}.tot .g td{font-weight:700;border-top:1.5px solid #1d1d1b}
.terms ol{margin:4px 0 0 16px;padding:0}.terms li{margin-bottom:3px}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:12px}.sign .line{height:46px}
.foot{margin-top:10px;border-top:1px solid #b9b7af;padding-top:4px;text-align:center}
.draft{position:fixed;top:40%;left:15%;font-size:80px;color:rgba(200,0,0,.08);transform:rotate(-25deg)}
`;

function header(input: RenderInput) {
  const s = input.snapshot.seller;
  const ids = [
    s.gstin ? `GSTIN: ${s.gstin}` : '',
    ...(s.identifiers || []).filter((i) => i.value?.trim()).map((i) => `${i.label}: ${i.value}`),
  ].filter(Boolean);
  const contact = [s.phone ? `Ph: ${s.phone}` : '', s.email, s.website].filter(Boolean);
  return `<div class="head">${input.logoUrl ? `<img src="${esc(input.logoUrl)}"/>` : ''}
  <div class="co"><h1>${esc(s.companyName)}</h1><div>${br(s.address)}</div>
  ${ids.length ? `<div class="small">${ids.map(esc).join(' &nbsp;|&nbsp; ')}</div>` : ''}
  ${contact.length ? `<div class="small">${contact.map(esc).join(' &nbsp;|&nbsp; ')}</div>` : ''}</div></div>`;
}

function party(title: string, p: ProformaData['buyer'], placeOfSupply?: string) {
  const lines = [
    `<strong>${esc(p.name)}</strong>`,
    p.address ? br(p.address) : '',
    p.country ? esc(p.country) : '',
    p.gstin ? `GSTIN: ${esc(p.gstin)}` : '',
    p.contact || p.phone ? `Contact: ${esc([p.contact, p.phone].filter(Boolean).join(', '))}` : '',
    p.email ? esc(p.email) : '',
    placeOfSupply ? `Place of supply: ${esc(stateLabel(placeOfSupply))}` : '',
  ].filter(Boolean);
  return `<div class="box"><h4>${esc(title)}</h4>${lines.join('<br/>')}</div>`;
}

function blocksHtml(input: RenderInput) {
  const tpl = input.snapshot.template;
  return (tpl.blocks || [])
    .filter((b) => b.enabled)
    .map((b) => {
      const vals = input.data.blocks?.[b.key] || {};
      const rows = b.fields
        .map((f) => [f.label, vals[f.key] ?? f.defaultValue ?? ''] as const)
        .filter(([, v]) => String(v).trim());
      if (!rows.length) return '';
      return `<div class="box"><h4>${esc(b.title)}</h4>${rows
        .map(([l, v]) => `<span class="muted">${esc(l)}:</span> ${br(v)}`)
        .join('<br/>')}</div>`;
    })
    .filter(Boolean)
    .join('');
}

function metaHtml(input: RenderInput, extra: [string, string][] = []) {
  const rows: [string, string][] = [
    ['No.', input.number || 'DRAFT'],
    ['Date', dmy(input.issueDate)],
    ...(input.validUntil ? ([['Valid till', dmy(input.validUntil)]] as [string, string][]) : []),
    ...(input.data.poRef ? ([['PO / Buyer ref', input.data.poRef]] as [string, string][]) : []),
    ...extra,
  ];
  return `<table class="meta">${rows
    .map(([l, v]) => `<tr><td class="muted" style="width:110px">${esc(l)}</td><td><strong>${esc(v)}</strong></td></tr>`)
    .join('')}</table>`;
}

export function renderProformaHtml(input: RenderInput): string {
  const { data, snapshot } = input;
  const tpl = snapshot.template;
  const totals = input.totals as ProformaTotals | null;
  const cur = tpl.currency;
  const showHsn = (tpl.hsnDigits || 0) > 0;
  const showDisc = data.items.some((i) => Number(i.discountPct) > 0);
  const cols = tpl.columns || [];

  const head = `<tr><th class="c" style="width:24px">Sl</th><th>Description of goods</th>${cols
    .map((c) => `<th>${esc(c.label)}</th>`)
    .join('')}${showHsn ? `<th>${esc(tpl.hsnLabel || 'HSN')}</th>` : ''}<th class="r">Qty</th><th>Unit</th><th class="r">Rate (${esc(cur)})</th>${
    showDisc ? '<th class="r">Disc %</th>' : ''
  }<th class="r">Amount (${esc(cur)})</th></tr>`;
  const body = data.items
    .map((it, i) => {
      const a = lineAmounts(it);
      return `<tr><td class="c">${i + 1}</td><td>${br(it.description)}</td>${cols
        .map((c) => `<td>${esc(it.extra?.[c.key] ?? '')}</td>`)
        .join('')}${showHsn ? `<td>${esc(it.hsn || '')}</td>` : ''}<td class="r">${formatQty(it.qty, cur)}</td><td>${esc(it.unit)}</td><td class="r">${formatMoney(it.rate, cur).replace(/^[^\d-]+/, '')}</td>${
        showDisc ? `<td class="r">${Number(it.discountPct) || ''}</td>` : ''
      }<td class="r">${formatMoney(a.net, cur).replace(/^[^\d-]+/, '')}</td></tr>`;
    })
    .join('');

  const totRows: string[] = [];
  if (totals) {
    const charges = (data.charges || []).filter((c) => Number(c.amount));
    if (charges.length) {
      totRows.push(`<tr><td>Goods value</td><td class="r">${formatMoney(totals.itemsSubtotal - totals.discountTotal, cur)}</td></tr>`);
      for (const c of charges) {
        totRows.push(`<tr><td>${esc(c.label)}${c.taxable ? '' : ' (non-taxable)'}</td><td class="r">${formatMoney(c.amount, cur)}</td></tr>`);
      }
    }
    if (totals.taxLines.length) {
      totRows.push(`<tr><td>Taxable value</td><td class="r">${formatMoney(totals.taxableValue, cur)}</td></tr>`);
      for (const t of totals.taxLines) {
        totRows.push(`<tr><td>${esc(t.label)}</td><td class="r">${formatMoney(t.amount, cur)}</td></tr>`);
      }
    }
    if (totals.roundOff) totRows.push(`<tr><td>Round off</td><td class="r">${formatMoney(totals.roundOff, cur)}</td></tr>`);
    totRows.push(`<tr class="g"><td>GRAND TOTAL (${esc(cur)})</td><td class="r">${formatMoney(totals.grandTotal, cur)}</td></tr>`);
  }

  const bank = snapshot.bank;
  const bankRows: [string, string | undefined][] = bank
    ? [
        ['A/c name', bank.accountName],
        ['Bank', bank.bankName],
        ['A/c no.', bank.accountNumber],
        ['IFSC', bank.ifsc],
        ['SWIFT', bank.swift],
        ['Branch', bank.branch],
        ['AD code', bank.adCode],
        ['Intermediary', bank.intermediaryBank],
      ]
    : [];
  const terms = fillTerms(tpl.terms, termVariables(data, tpl));
  const orderTerms: [string, string][] = [
    ['Advance', `${data.terms.advancePct}%`],
    ['Delivery / shipment', `${data.terms.deliveryDays} days from advance`],
    ['Validity', `${data.terms.validityDays} days`],
  ];
  const isDraft = !['approved', 'sent', 'viewed', 'accepted'].includes(input.status);

  return `<!doctype html><html><head><meta charset="utf-8"/><style>${CSS}</style></head><body><div class="page">
${isDraft ? '<div class="draft">DRAFT</div>' : ''}
${header(input)}
<div class="title">${esc(tpl.title || 'PROFORMA INVOICE')}</div>
${tpl.subtitle ? `<div class="sub muted">${esc(tpl.subtitle)}</div>` : ''}
<div class="grid"><div>${metaHtml(input)}</div><div></div></div>
<div class="grid">${party('Bill to', data.buyer, tpl.taxMode === 'india_gst' ? data.placeOfSupplyStateCode : undefined)}${blocksHtml(input)}</div>
<table>${head}${body}</table>
<div class="grid"><div>${totals?.toleranceNote ? `<p class="small">${esc(totals.toleranceNote)}</p>` : ''}
${totals ? `<p><span class="muted">Amount in words:</span> <strong>${esc(totals.amountInWords)}</strong></p>` : ''}
${data.notes ? `<p>${br(data.notes)}</p>` : ''}</div>
<div><table class="tot">${totRows.join('')}</table></div></div>
<div class="grid"><div class="box"><h4>Order terms</h4>${orderTerms
    .map(([l, v]) => `<span class="muted">${esc(l)}:</span> ${esc(v)}`)
    .join('<br/>')}</div>
${bank ? `<div class="box"><h4>Bank details (pay only to this account)</h4>${bankRows
    .filter(([, v]) => v && String(v).trim())
    .map(([l, v]) => `<span class="muted">${esc(l)}:</span> ${esc(v)}`)
    .join('<br/>')}</div>` : '<div></div>'}</div>
${terms.length ? `<div class="terms box"><h4>Terms &amp; conditions</h4><ol>${terms
    .map((t) => `<li>${esc(t.replace(/^\d+[.)]\s*/, ''))}</li>`)
    .join('')}</ol></div>` : ''}
${tpl.showBuyerAcceptance ? `<p class="small">We have read, understood and accept this ${esc((tpl.title || 'Proforma Invoice').toLowerCase())} and its terms &amp; conditions.</p>
<div class="sign"><div class="box"><h4>Accepted by buyer</h4>Company:<br/>Authorised signatory:<br/>Signature &amp; stamp:<div class="line"></div>Date &amp; place:</div>
<div class="box" style="text-align:right"><h4>For ${esc(snapshot.seller.companyName)}</h4>${
    input.signatureUrl ? `<img src="${esc(input.signatureUrl)}" style="max-height:60px"/>` : '<div class="line"></div>'
  }<br/>Authorised signatory</div></div>` : ''}
<div class="foot small muted">${[tpl.termsVersion, 'E.&amp;O.E.', tpl.footerNote ? esc(tpl.footerNote) : 'Computer-generated document']
    .filter(Boolean)
    .join(' &nbsp;|&nbsp; ')}</div>
</div></body></html>`;
}

export function renderPackingHtml(input: RenderInput): string {
  const { data, snapshot } = input;
  const tpl = snapshot.template;
  const pk = packingUnitsFor(data, tpl.packing);
  const dp = Math.min(Math.max(Math.round(Number(pk.decimals ?? 2)), 0), 3);
  const totals = input.totals as PackingTotals | null;
  const rows = data.packingRows || [];
  const extraCols = pk.columns || [];
  const area = esc(pk.areaUnit);
  const len = esc(pk.lengthUnit);
  const headerVals = Object.entries(data.packingHeader || {}).filter(([, v]) => String(v).trim());

  const lotTable = totals
    ? `<table><tr><th>Sl</th><th>Lot / bundle</th><th class="r">Pcs</th><th class="r">Gross ${area}</th><th class="r">Less ${area}</th><th class="r">Net ${area}</th></tr>${totals.lots
        .map(
          (l, i) =>
            `<tr><td>${i + 1}</td><td>${esc(l.lot)}</td><td class="r">${l.pieces}</td><td class="r">${l.gross.toFixed(dp)}</td><td class="r">${l.less.toFixed(dp)}</td><td class="r">${l.net.toFixed(dp)}</td></tr>`,
        )
        .join('')}<tr><th colspan="2">TOTAL</th><th class="r">${totals.pieces}</th><th class="r">${totals.gross.toFixed(dp)}</th><th class="r">${totals.less.toFixed(dp)}</th><th class="r">${totals.net.toFixed(dp)}</th></tr></table>`
    : '';
  const rowById = new Map((totals?.rows || []).map((r) => [r.id, r]));
  const lessHead = Array.from({ length: pk.lessCuts }, (_, i) => `<th class="r">Less ${i + 1} (L×W)</th>`).join('');
  const slab = rows
    .map((r, i) => {
      const t = rowById.get(r.id);
      return `<tr><td>${i + 1}</td><td>${esc(r.lot)}</td>${extraCols
        .map((c) => `<td>${esc(r.extra?.[c.key] ?? '')}</td>`)
        .join('')}<td class="r">${Math.max(1, Math.round(Number(r.pieces) || 1))}</td><td class="r">${r.length}</td><td class="r">${r.width}</td><td class="r">${t ? t.gross.toFixed(dp) : ''}</td>${Array.from(
        { length: pk.lessCuts },
        (_, k) => {
          const c = r.less?.[k];
          return `<td class="r">${c && (c.length || c.width) ? `${c.length}×${c.width}` : ''}</td>`;
        },
      ).join('')}<td class="r">${t ? t.net.toFixed(dp) : ''}</td></tr>`;
    })
    .join('');

  return `<!doctype html><html><head><meta charset="utf-8"/><style>${CSS}</style></head><body><div class="page">
${header(input)}
<div class="title">${esc(tpl.title || 'PACKING LIST')}</div>
<div class="sub muted">Measurements in ${len}; area in ${area}. Net = gross − less cuts.</div>
<div class="grid"><div>${metaHtml(input, input.sourceNumber ? [['Against PI', input.sourceNumber]] : [])}</div>
<div>${data.buyer?.name ? party('Consignee', data.buyer) : ''}</div></div>
${headerVals.length ? `<div class="box">${headerVals.map(([k, v]) => `<span class="muted">${esc(k)}:</span> ${esc(v)}`).join(' &nbsp;|&nbsp; ')}</div>` : ''}
<h4>Lot summary</h4>${lotTable}
<h4>Piece-wise measurement</h4>
<table><tr><th>Sl</th><th>Lot</th>${extraCols.map((c) => `<th>${esc(c.label)}</th>`).join('')}<th class="r">Pcs</th><th class="r">L (${len})</th><th class="r">W (${len})</th><th class="r">Gross ${area}</th>${lessHead}<th class="r">Net ${area}</th></tr>${slab}</table>
<div class="sign"><div class="box">Prepared by (name &amp; sign):<div class="line"></div></div><div class="box">Loaded &amp; checked by / buyer representative:<div class="line"></div></div></div>
<div class="foot small muted">${esc(tpl.termsVersion || '')} &nbsp;|&nbsp; This measurement list forms part of the invoice.</div>
</div></body></html>`;
}

const csvCell = (v: unknown) => {
  const t = String(v ?? '');
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/**
 * A packing list as CSV (opens in Excel): header details, then one line per row (lot, extra
 * columns, pcs, L, W, gross, each less cut, net) and the totals. Starts with a BOM so Excel reads
 * UTF-8.
 */
export function renderPackingCsv(input: {
  number: string | null;
  issueDate: string | null;
  data: ProformaData;
  totals: PackingTotals | null;
  packing: Parameters<typeof packingUnitsFor>[1];
}): string {
  const pk = packingUnitsFor(input.data, input.packing);
  const dp = Math.min(Math.max(Math.round(Number(pk.decimals ?? 2)), 0), 3);
  const cuts = Math.max(0, pk.lessCuts || 0);
  const extra = pk.columns || [];
  const rows = input.data.packingRows || [];
  const byId = new Map((input.totals?.rows || []).map((r) => [r.id, r]));
  const lines: unknown[][] = [];
  lines.push(['Packing list', input.number || 'Draft']);
  if (input.issueDate) lines.push(['Issue date', input.issueDate]);
  if (input.data.buyer?.name) lines.push(['Consignee', input.data.buyer.name]);
  for (const [k, v] of Object.entries(input.data.packingHeader || {})) if (String(v).trim()) lines.push([k, v]);
  lines.push([]);
  const area = pk.areaUnit;
  const len = pk.lengthUnit;
  lines.push([
    'Sl',
    'Lot',
    ...extra.map((c) => c.label),
    'Pcs',
    `L (${len})`,
    `W (${len})`,
    `Gross ${area}`,
    ...Array.from({ length: cuts }, (_, i) => `Less ${i + 1} (L x W)`),
    `Net ${area}`,
  ]);
  rows.forEach((r, i) => {
    const t = byId.get(r.id);
    lines.push([
      i + 1,
      r.lot,
      ...extra.map((c) => r.extra?.[c.key] ?? ''),
      Math.max(1, Math.round(Number(r.pieces) || 1)),
      r.length,
      r.width,
      t ? t.gross.toFixed(dp) : '',
      ...Array.from({ length: cuts }, (_, k) => {
        const c = r.less?.[k];
        return c && (c.length || c.width) ? `${c.length} x ${c.width}` : '';
      }),
      t ? t.net.toFixed(dp) : '',
    ]);
  });
  const tot = input.totals;
  if (tot) {
    lines.push([]);
    lines.push(['Total pcs', tot.pieces]);
    lines.push([`Gross ${area}`, tot.gross.toFixed(dp)]);
    lines.push([`Less ${area}`, tot.less.toFixed(dp)]);
    lines.push([`Net ${area}`, tot.net.toFixed(dp)]);
  }
  return '\uFEFF' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
