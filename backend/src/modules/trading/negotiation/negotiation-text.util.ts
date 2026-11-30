/**
 * English wording of decided negotiation actions (the phrasing step may rewrite them in the chat's
 * language, numbers unchanged). Truthful only: no fake stock, buyer or deadline; leverage only from a
 * real quote and without naming that vendor. Pure.
 */
import type { MesoPackage } from './negotiation-engine.util.js';

export function counterText(rate: number, unit: string, packages: MesoPackage[] = []): string {
  const lines = [`I checked with the team. The best rate I can do is ₹${rate} per ${unit}.`];
  let n = 2;
  for (const p of packages) {
    if (p.key === 'base') continue;
    if (p.key === 'more_qty') lines.push(`Option ${n++}: ₹${p.rate} per ${unit} for ${p.qty} ${unit}${p.note ? ` (${p.note})` : ''}.`);
    if (p.key === 'full_advance') lines.push(`Option ${n++}: ₹${p.rate} per ${unit} with 100% advance.`);
    if (p.key === 'slow_delivery') lines.push(`Option ${n++}: ₹${p.rate} per ${unit} with delivery in ${p.deliveryDays} days.`);
  }
  return lines.join('\n');
}

export function acceptText(rate: number, unit: string): string {
  return `Done. ₹${rate} per ${unit} is confirmed. I will share the proforma invoice shortly.`;
}

export function vendorAskText(ask: number, unit: string, item: string, leverageRate: number | null): string {
  return `For ${item}, can you do ₹${ask} per ${unit}?${leverageRate ? ` I have another offer at ₹${leverageRate} per ${unit}.` : ''}`;
}

export function vendorCounterText(rate: number, unit: string): string {
  return `Can we close at ₹${rate} per ${unit}?`;
}

export const CUSTOMER_WAIT_TEXT = 'Let me check this rate. I will get back to you shortly.';
