/**
 * How the eval graders and the simulated customer name the business (fix package F1): from the org's
 * own business profile (company name, industry, description), never one trade's words. With no profile
 * the line is neutral.
 */
import { eq } from 'drizzle-orm';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';

export const NEUTRAL_BUSINESS_LINE = 'an Indian business that sells on WhatsApp';

/** "Acme Sofas, a business in home furniture (Sofas and beds made to order)". Pure. */
export function describeBusiness(p: {
  companyName?: string | null;
  industry?: string | null;
  description?: string | null;
} | null | undefined): string {
  const name = String(p?.companyName ?? '').trim().slice(0, 80);
  const industry = String(p?.industry ?? '').trim().slice(0, 120);
  const about = String(p?.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!name && !industry && !about) return NEUTRAL_BUSINESS_LINE;
  const parts = [name || 'a business'];
  if (industry) parts.push(`a business in ${industry}`);
  let line = parts.join(', ');
  if (about) line += ` (${about})`;
  return line;
}

export async function loadBusinessLine(db: any, organizationId: string): Promise<string> {
  try {
    const [p] = await db
      .select({
        companyName: businessProfiles.companyName,
        industry: businessProfiles.industry,
        description: businessProfiles.description,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    return describeBusiness(p);
  } catch {
    return NEUTRAL_BUSINESS_LINE;
  }
}
