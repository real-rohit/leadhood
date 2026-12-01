import { Injectable } from '@nestjs/common';
import { normalizePhoneNumber } from '../leads/utils/phone.util.js';
import { IndiamartLeadPayload } from './indiamart.types.js';

/** Digits suitable for conversations.customerPhone / WhatsApp `to` (e.g. 9198…). */
export function toWhatsappPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10) return null;
  const last10 = digits.slice(-10);
  if (!/^[6-9]\d{9}$/.test(last10)) {
    // Non-Indian: keep full digit string if long enough
    return digits.length >= 10 ? digits : null;
  }
  return `91${last10}`;
}

export function extractIndiamartLeadBody(
  raw: Record<string, any>,
): IndiamartLeadPayload | null {
  if (!raw || typeof raw !== 'object') return null;

  // Push envelope: { CODE, STATUS, RESPONSE: { ... } } or nested body.RESPONSE
  const candidates = [
    raw.RESPONSE,
    raw.body?.RESPONSE,
    raw.body,
    raw,
  ];

  for (const c of candidates) {
    if (c && typeof c === 'object' && (c.UNIQUE_QUERY_ID || c.unique_query_id)) {
      return normalizePayloadKeys(c);
    }
  }
  return null;
}

function normalizePayloadKeys(p: Record<string, any>): IndiamartLeadPayload {
  const out: IndiamartLeadPayload = { ...p };
  if (!out.UNIQUE_QUERY_ID && p.unique_query_id) {
    out.UNIQUE_QUERY_ID = String(p.unique_query_id);
  }
  return out;
}

@Injectable()
export class IndiamartPayloadMapper {
  mapForLead(payload: IndiamartLeadPayload) {
    const phone =
      toWhatsappPhone(
        (payload.SENDER_MOBILE as string) ||
          (payload.SENDER_MOBILE_ALT as string) ||
          (payload.SENDER_PHONE as string) ||
          null,
      ) || null;

    const name =
      (payload.SENDER_NAME && String(payload.SENDER_NAME).trim()) ||
      'IndiaMART Buyer';

    const productName = payload.QUERY_PRODUCT_NAME
      ? String(payload.QUERY_PRODUCT_NAME)
      : null;
    const subject = payload.SUBJECT ? String(payload.SUBJECT) : null;
    const message = payload.QUERY_MESSAGE
      ? String(payload.QUERY_MESSAGE)
      : null;

    const summaryParts = [
      subject,
      productName ? `Product: ${productName}` : null,
      message,
    ].filter(Boolean);

    return {
      name,
      phone,
      phoneDigits: phone ? normalizePhoneNumber(phone) : null,
      email: payload.SENDER_EMAIL
        ? String(payload.SENDER_EMAIL)
        : payload.SENDER_EMAIL_ALT
          ? String(payload.SENDER_EMAIL_ALT)
          : null,
      company: payload.SENDER_COMPANY
        ? String(payload.SENDER_COMPANY)
        : null,
      uniqueQueryId: String(payload.UNIQUE_QUERY_ID || ''),
      queryType: payload.QUERY_TYPE ? String(payload.QUERY_TYPE) : null,
      customerData: {
        source: 'indiamart',
        indiamartUniqueQueryId: String(payload.UNIQUE_QUERY_ID || ''),
        queryType: payload.QUERY_TYPE || null,
        queryTime: payload.QUERY_TIME || null,
        productName,
        subject,
        message,
        mcatName: payload.QUERY_MCAT_NAME || null,
        city: payload.SENDER_CITY || null,
        state: payload.SENDER_STATE || null,
        pincode: payload.SENDER_PINCODE || null,
        countryIso: payload.SENDER_COUNTRY_ISO || null,
        address: payload.SENDER_ADDRESS || null,
        mobileAlt: payload.SENDER_MOBILE_ALT || null,
      },
      aiMemory: {
        summary: summaryParts.join('\n').slice(0, 2000) ||
          'Lead received from IndiaMART.',
      },
      productName,
    };
  }
}
