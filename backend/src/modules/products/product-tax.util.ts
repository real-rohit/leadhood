import { BadRequestException } from '@nestjs/common';

/**
 * HSN/HS code and GST % on a product or category (used on proforma invoices).
 * undefined = not sent (leave as is); '' / null = clear (falls back to category / org HSN rate).
 */
export function normalizeHsnCode(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const code = String(v).replace(/\s/g, '');
  if (!code) return null;
  if (!/^\d{2,8}$/.test(code)) throw new BadRequestException('HSN code must be 2 to 8 digits');
  return code;
}

export function normalizeTaxRatePct(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new BadRequestException('GST % must be between 0 and 100');
  return String(Math.round(n * 100) / 100);
}

/** Both fields for an insert / update, only the ones that were sent. */
export function taxFieldValues(dto: { hsnCode?: unknown; taxRatePct?: unknown }) {
  const out: { hsnCode?: string | null; taxRatePct?: string | null } = {};
  const hsn = normalizeHsnCode(dto.hsnCode);
  const rate = normalizeTaxRatePct(dto.taxRatePct);
  if (hsn !== undefined) out.hsnCode = hsn;
  if (rate !== undefined) out.taxRatePct = rate;
  return out;
}
