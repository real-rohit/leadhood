import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { toEvolutionCustomerPhone } from '../../leads/utils/phone.util.js';
import type { BroadcastTimezoneSource } from '../../../core/database/schema/broadcasts.js';
import { currentOrgTimezone } from '../../../shared/utils/request-timezone.context.js';

/** Single-zone countries: calling-code/ISO → one IANA zone. */
const PRIMARY_TZ_BY_REGION: Record<string, string> = {
  IN: 'Asia/Kolkata',
  AE: 'Asia/Dubai',
  SA: 'Asia/Riyadh',
  QA: 'Asia/Qatar',
  KW: 'Asia/Kuwait',
  BH: 'Asia/Bahrain',
  OM: 'Asia/Muscat',
  SG: 'Asia/Singapore',
  MY: 'Asia/Kuala_Lumpur',
  TH: 'Asia/Bangkok',
  VN: 'Asia/Ho_Chi_Minh',
  PH: 'Asia/Manila',
  PK: 'Asia/Karachi',
  BD: 'Asia/Dhaka',
  LK: 'Asia/Colombo',
  NP: 'Asia/Kathmandu',
  JP: 'Asia/Tokyo',
  KR: 'Asia/Seoul',
  CN: 'Asia/Shanghai',
  HK: 'Asia/Hong_Kong',
  TW: 'Asia/Taipei',
  GB: 'Europe/London',
  IE: 'Europe/Dublin',
  FR: 'Europe/Paris',
  DE: 'Europe/Berlin',
  IT: 'Europe/Rome',
  ES: 'Europe/Madrid',
  NL: 'Europe/Amsterdam',
  BE: 'Europe/Brussels',
  CH: 'Europe/Zurich',
  AT: 'Europe/Vienna',
  PL: 'Europe/Warsaw',
  SE: 'Europe/Stockholm',
  NO: 'Europe/Oslo',
  DK: 'Europe/Copenhagen',
  FI: 'Europe/Helsinki',
  GR: 'Europe/Athens',
  TR: 'Europe/Istanbul',
  EG: 'Africa/Cairo',
  ZA: 'Africa/Johannesburg',
  NG: 'Africa/Lagos',
  KE: 'Africa/Nairobi',
  NZ: 'Pacific/Auckland',
  IL: 'Asia/Jerusalem',
};

/** Multi-zone countries: send only when every zone is inside the window. */
const OVERLAP_TZ_BY_REGION: Record<string, string[]> = {
  US: [
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'America/Anchorage',
    'Pacific/Honolulu',
  ],
  CA: [
    'America/St_Johns',
    'America/Halifax',
    'America/Toronto',
    'America/Winnipeg',
    'America/Edmonton',
    'America/Vancouver',
  ],
  AU: [
    'Australia/Sydney',
    'Australia/Adelaide',
    'Australia/Darwin',
    'Australia/Perth',
  ],
  RU: ['Europe/Kaliningrad', 'Europe/Moscow', 'Asia/Yekaterinburg', 'Asia/Vladivostok'],
  BR: ['America/Noronha', 'America/Sao_Paulo', 'America/Manaus', 'America/Rio_Branco'],
  MX: ['America/Mexico_City', 'America/Cancun', 'America/Tijuana'],
  ID: ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'],
  KZ: ['Asia/Almaty', 'Asia/Aqtobe'],
};

const DEFAULT_REGION = 'IN';

export type PhoneTimezoneResult = {
  country: string | null;
  e164Digits: string | null;
  inferredTimezone: string;
  timezones: string[];
  source: BroadcastTimezoneSource;
};

function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, '');
}

function resultForRegion(
  region: string,
  e164Digits: string | null,
  fallbackTz: string,
): PhoneTimezoneResult {
  const overlap = OVERLAP_TZ_BY_REGION[region];
  if (overlap?.length) {
    return {
      country: region,
      e164Digits,
      inferredTimezone: overlap[0],
      timezones: overlap,
      source: 'phone_overlap',
    };
  }
  const primary = PRIMARY_TZ_BY_REGION[region];
  if (primary) {
    return {
      country: region,
      e164Digits,
      inferredTimezone: primary,
      timezones: [primary],
      source: 'phone_country',
    };
  }
  return {
    country: region,
    e164Digits,
    inferredTimezone: fallbackTz,
    timezones: [fallbackTz],
    source: 'fallback',
  };
}

/**
 * Infer IANA timezone(s) from a phone number. Country-level only —
 * never city-accurate. 10-digit Indian mobiles default to +91.
 */
export function inferTimezoneFromPhone(
  rawPhone: string | null | undefined,
  opts?: { defaultRegion?: string; fallbackTimezone?: string },
): PhoneTimezoneResult {
  const fallbackTz = (opts?.fallbackTimezone || '').trim() || currentOrgTimezone();
  const defaultRegion = (
    opts?.defaultRegion || DEFAULT_REGION
  ).toUpperCase();

  const empty: PhoneTimezoneResult = {
    country: null,
    e164Digits: null,
    inferredTimezone: fallbackTz,
    timezones: [fallbackTz],
    source: 'fallback',
  };
  if (!rawPhone?.trim()) return empty;

  const evo = toEvolutionCustomerPhone(rawPhone) || digitsOnly(rawPhone);
  const withPlus = evo.startsWith('+') ? evo : `+${evo}`;

  const parsed =
    parsePhoneNumberFromString(withPlus) ||
    parsePhoneNumberFromString(rawPhone, defaultRegion as any);

  if (parsed?.isValid() && parsed.country) {
    const e164Digits = parsed.number.replace(/\D/g, '');
    return resultForRegion(parsed.country, e164Digits, fallbackTz);
  }

  if (evo.length === 10 && /^[6-9]\d{9}$/.test(evo)) {
    return resultForRegion('IN', `91${evo}`, fallbackTz);
  }
  if (evo.length === 12 && evo.startsWith('91') && /^[6-9]\d{9}$/.test(evo.slice(2))) {
    return resultForRegion('IN', evo, fallbackTz);
  }

  return {
    ...empty,
    e164Digits: evo.length >= 8 ? evo : null,
  };
}

export function timezoneLabel(result: PhoneTimezoneResult): string {
  if (!result.country) return `unknown → ${result.inferredTimezone}`;
  if (result.source === 'phone_overlap') {
    return `${result.country} (overlap)`;
  }
  return result.country;
}
