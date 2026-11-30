import { BadRequestException } from '@nestjs/common';

/**
 * `organizations.settings.tradingOps` (CONTRACT.md "B's extra settings"): the owner's daily brief
 * (on / off, hour in the org's time zone) and the transporters asked for transport rates.
 * `lastBriefDay` is written by the brief job only.
 */
export interface TradingOps {
  briefEnabled: boolean;
  /** 0-23, org time zone. */
  briefHour: number;
  transporterLeadIds: string[];
  lastBriefDay: string | null;
}

export const DEFAULT_BRIEF_HOUR = 9;
export const MAX_TRANSPORTERS = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const validHour = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23;

/** Stored value (any shape) → full TradingOps with defaults. */
export function resolveTradingOps(raw: unknown): TradingOps {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const ids = Array.isArray(o.transporterLeadIds) ? o.transporterLeadIds.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)) : [];
  return {
    briefEnabled: o.briefEnabled !== false,
    briefHour: validHour(o.briefHour) ? (o.briefHour as number) : DEFAULT_BRIEF_HOUR,
    transporterLeadIds: [...new Set(ids)].slice(0, MAX_TRANSPORTERS),
    lastBriefDay: typeof o.lastBriefDay === 'string' ? o.lastBriefDay : null,
  };
}

/** PATCH body → the fields to merge (only the ones sent). Throws on a wrong value. */
export function parseTradingOpsPatch(body: unknown): Partial<Omit<TradingOps, 'lastBriefDay'>> {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const out: Partial<Omit<TradingOps, 'lastBriefDay'>> = {};
  if (b.briefEnabled !== undefined) {
    if (typeof b.briefEnabled !== 'boolean') throw new BadRequestException('briefEnabled must be true or false.');
    out.briefEnabled = b.briefEnabled;
  }
  if (b.briefHour !== undefined) {
    if (!validHour(b.briefHour)) throw new BadRequestException('The brief hour must be a whole number from 0 to 23.');
    out.briefHour = b.briefHour as number;
  }
  if (b.transporterLeadIds !== undefined) {
    if (!Array.isArray(b.transporterLeadIds) || b.transporterLeadIds.some((x) => typeof x !== 'string' || !UUID_RE.test(x))) {
      throw new BadRequestException('transporterLeadIds must be a list of lead ids.');
    }
    const ids = [...new Set(b.transporterLeadIds as string[])];
    if (ids.length > MAX_TRANSPORTERS) throw new BadRequestException('Pick at most 10 transporters.');
    out.transporterLeadIds = ids;
  }
  return out;
}
