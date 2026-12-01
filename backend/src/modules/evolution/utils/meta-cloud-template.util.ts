import type { WhatsappTemplateButton } from '../../../core/database/schema/whatsapp_templates.js';
import {
  buildDoubletickCreatePayload,
  extractTemplateVariables,
  type CreateWhatsappTemplateInput,
} from './whatsapp-template.util.js';

/** Languages offered in the template form (Meta language codes). */
export const META_TEMPLATE_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'en_US', label: 'English (US)' },
  { code: 'en_GB', label: 'English (UK)' },
  { code: 'hi', label: 'Hindi' },
  { code: 'gu', label: 'Gujarati' },
  { code: 'mr', label: 'Marathi' },
  { code: 'pa', label: 'Punjabi' },
  { code: 'bn', label: 'Bengali' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' },
  { code: 'kn', label: 'Kannada' },
  { code: 'ml', label: 'Malayalam' },
  { code: 'ur', label: 'Urdu' },
  { code: 'ar', label: 'Arabic' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'pt_BR', label: 'Portuguese (Brazil)' },
  { code: 'id', label: 'Indonesian' },
] as const;

export type MetaParameterFormat = 'NAMED' | 'POSITIONAL';

/** {{1}} {{2}} → POSITIONAL; {{customer_name}} → NAMED. Mixed is not allowed by Meta. */
export function metaParameterFormat(variables: string[]): MetaParameterFormat {
  return variables.length && variables.every((v) => /^\d+$/.test(v)) ? 'POSITIONAL' : 'NAMED';
}

export type MetaTemplateGraphPayload = {
  name: string;
  language: string;
  category: 'MARKETING' | 'UTILITY';
  allow_category_change?: boolean;
  parameter_format: MetaParameterFormat;
  components: Array<Record<string, unknown>>;
};

/**
 * Validates the CRM template form and builds the Graph `POST /{waba}/message_templates` body.
 * A media header needs `headerHandle` (the resumable-upload handle of the sample file).
 * Throws Error with a readable message.
 */
export function buildMetaTemplatePayload(
  input: CreateWhatsappTemplateInput,
  headerHandle?: string | null,
): MetaTemplateGraphPayload {
  const allButtons = (input.buttons || []).filter((b) => b && b.type);
  const copyCode = allButtons.filter((b) => b.type === 'COPY_CODE');
  // Shared checks (name, body, header, footer, button texts and limits).
  const base = buildDoubletickCreatePayload({
    ...input,
    buttons: allButtons.filter((b) => b.type !== 'COPY_CODE'),
  });

  const bodyText = base.components.body.text;
  const variables = extractTemplateVariables(bodyText);
  const numeric = variables.filter((v) => /^\d+$/.test(v));
  if (numeric.length && numeric.length !== variables.length) {
    throw new Error('Use either numbered variables ({{1}}, {{2}}) or named ones ({{customer_name}}), not both.');
  }
  const format = metaParameterFormat(variables);
  if (format === 'POSITIONAL') {
    variables.forEach((v, i) => {
      if (Number(v) !== i + 1) throw new Error('Numbered variables must go {{1}}, {{2}}, {{3}} in order.');
    });
  } else {
    for (const v of variables) {
      if (!/^[a-z][a-z0-9_]*$/.test(v)) {
        throw new Error(`Variable {{${v}}} must be lowercase letters, numbers and underscores.`);
      }
    }
  }
  if (copyCode.length > 1) throw new Error('At most 1 copy-code button.');
  if (allButtons.length > 10) throw new Error('At most 10 buttons.');

  const components: Array<Record<string, unknown>> = [];
  const header = base.components.header;
  if (header?.format === 'TEXT') {
    components.push({ type: 'HEADER', format: 'TEXT', text: header.text });
  } else if (header) {
    if (!headerHandle) throw new Error('The header sample file could not be uploaded to Meta.');
    components.push({
      type: 'HEADER',
      format: header.format,
      example: { header_handle: [headerHandle] },
    });
  }

  const examples = (base.components.body.example || {}) as Record<string, string>;
  components.push({
    type: 'BODY',
    text: bodyText,
    ...(variables.length
      ? {
          example:
            format === 'POSITIONAL'
              ? { body_text: [variables.map((v) => examples[v])] }
              : {
                  body_text_named_params: variables.map((v) => ({
                    param_name: v,
                    example: examples[v],
                  })),
                },
        }
      : {}),
  });

  if (base.components.footer?.text) {
    components.push({ type: 'FOOTER', text: base.components.footer.text });
  }

  if (allButtons.length) {
    components.push({
      type: 'BUTTONS',
      buttons: allButtons.map((b) => {
        if (b.type === 'COPY_CODE') {
          const code = String(b.example || '').trim();
          if (!code) throw new Error('The copy-code button needs a sample code.');
          if (code.length > 15) throw new Error('The offer code must be 15 characters or less.');
          return { type: 'COPY_CODE', example: code };
        }
        const text = String(b.text || '').trim();
        if (b.type === 'URL') {
          const url = String(b.url || '').trim();
          const dynamic = /\{\{1\}\}/.test(url);
          if (dynamic && !String(b.example || '').trim()) {
            throw new Error(`Button "${text}" has a {{1}} link: add a sample ending for it.`);
          }
          return {
            type: 'URL',
            text,
            url,
            ...(dynamic ? { example: [url.replace('{{1}}', String(b.example).trim())] } : {}),
          };
        }
        if (b.type === 'PHONE_NUMBER') {
          return { type: 'PHONE_NUMBER', text, phone_number: String(b.phoneNumber || '').trim() };
        }
        return { type: 'QUICK_REPLY', text };
      }),
    });
  }

  return {
    name: base.name,
    language: input.language || 'en',
    category: base.category,
    allow_category_change: input.allowCategoryUpdate !== false,
    parameter_format: format,
    components,
  };
}

/** Local `whatsapp_templates` columns from one Graph message_templates item. */
export function metaTemplateItemToLocal(item: any) {
  const components = Array.isArray(item?.components) ? item.components : [];
  const find = (type: string) =>
    components.find((c: any) => String(c?.type || '').toUpperCase() === type);
  const header = find('HEADER');
  const body = find('BODY');
  const footer = find('FOOTER');
  const buttonsComp = find('BUTTONS');
  const bodyText = String(body?.text || '').trim();
  const bodyVariables = extractTemplateVariables(bodyText);
  const headerFormat = header?.format ? String(header.format).toUpperCase() : null;
  const rejected = String(item?.rejected_reason || '').trim();
  const quality = String(item?.quality_score?.score || '').trim().toUpperCase();
  const buttons: WhatsappTemplateButton[] = (buttonsComp?.buttons || []).map((b: any) => {
    const type = String(b?.type || '').toUpperCase();
    const example = Array.isArray(b?.example) ? b.example[0] : b?.example;
    return {
      type,
      ...(b?.text ? { text: String(b.text) } : {}),
      ...(b?.url ? { url: String(b.url) } : {}),
      ...(b?.phone_number ? { phoneNumber: String(b.phone_number) } : {}),
      ...(type === 'COPY_CODE' && example ? { example: String(example) } : {}),
      // Dynamic link: keep only the sample ending (what {{1}} stands for).
      ...(type === 'URL' && example && b?.url
        ? { example: String(example).replace(String(b.url).replace('{{1}}', ''), '') }
        : {}),
    };
  });
  return {
    providerTemplateId: item?.id !== undefined && item?.id !== null ? String(item.id) : null,
    name: String(item?.name || ''),
    language: String(item?.language || 'en'),
    category: String(item?.category || 'UTILITY').toUpperCase(),
    status: String(item?.status || 'PENDING').toUpperCase(),
    rejectedReason: rejected && rejected !== 'NONE' ? rejected : null,
    headerFormat,
    headerText: headerFormat === 'TEXT' ? String(header?.text || '') || null : null,
    // Meta's sample link expires; the CRM keeps its own link (set in the template settings).
    headerMediaUrl: null as string | null,
    bodyText,
    bodyVariables,
    footerText: footer?.text ? String(footer.text) : null,
    buttons,
    qualityScore: quality || null,
    parameterFormat: (String(item?.parameter_format || '').toUpperCase() ||
      metaParameterFormat(bodyVariables)) as string,
  };
}

export type MetaTemplateSendHeader =
  | { type: 'TEXT'; text: string }
  | { type: 'IMAGE' | 'VIDEO' | 'DOCUMENT'; mediaId?: string; link?: string; filename?: string };

/**
 * `template.components` for one Cloud API template send. `bodyVariables` (from the saved
 * template) decides NAMED vs POSITIONAL; unknown → positional, in the order given.
 */
export function buildMetaTemplateSendComponents(input: {
  bodyValues: string[];
  bodyVariables?: string[] | null;
  parameterFormat?: string | null;
  header?: MetaTemplateSendHeader | null;
  buttons?: WhatsappTemplateButton[] | null;
  /** Value per button index (dynamic link ending, offer code). Falls back to the saved sample. */
  buttonValues?: Record<number, string>;
}): Array<Record<string, unknown>> {
  const components: Array<Record<string, unknown>> = [];
  const header = input.header;
  if (header?.type === 'TEXT') {
    if (header.text) {
      components.push({ type: 'header', parameters: [{ type: 'text', text: header.text }] });
    }
  } else if (header) {
    const kind = header.type.toLowerCase();
    const ref: Record<string, unknown> = header.mediaId ? { id: header.mediaId } : { link: header.link };
    if (header.type === 'DOCUMENT' && header.filename) ref.filename = header.filename;
    components.push({ type: 'header', parameters: [{ type: kind, [kind]: ref }] });
  }

  const variables = input.bodyVariables || [];
  const named =
    variables.length === input.bodyValues.length &&
    (String(input.parameterFormat || '').toUpperCase() === 'NAMED' ||
      (!input.parameterFormat && metaParameterFormat(variables) === 'NAMED'));
  if (input.bodyValues.length) {
    components.push({
      type: 'body',
      parameters: input.bodyValues.map((text, i) => ({
        type: 'text',
        ...(named ? { parameter_name: variables[i] } : {}),
        text,
      })),
    });
  }

  (input.buttons || []).forEach((b, index) => {
    const value = String(input.buttonValues?.[index] ?? b.example ?? '').trim();
    if (b.type === 'COPY_CODE' && value) {
      components.push({
        type: 'button',
        sub_type: 'copy_code',
        index: String(index),
        parameters: [{ type: 'coupon_code', coupon_code: value }],
      });
    } else if (b.type === 'OTP' && value) {
      // Authentication template one-time-code button: Meta wants the code as a url parameter.
      components.push({
        type: 'button',
        sub_type: 'url',
        index: String(index),
        parameters: [{ type: 'text', text: value }],
      });
    } else if (b.type === 'URL' && /\{\{1\}\}/.test(String(b.url || '')) && value) {
      components.push({
        type: 'button',
        sub_type: 'url',
        index: String(index),
        parameters: [{ type: 'text', text: value }],
      });
    }
  });
  return components;
}

export type MetaCloudErrorKind =
  | 'window_closed'
  | 'undeliverable'
  | 'template'
  | 'experiment'
  | 'marketing_limit'
  | 'rate_limit'
  | 'payment'
  | 'auth'
  | 'account'
  | 'media'
  | 'opted_out'
  | 'unknown';

export type MetaCloudErrorInfo = {
  code: number | null;
  kind: MetaCloudErrorKind;
  /** Plain English text for the inbox / broadcast log. */
  message: string;
  /** Sending the same message again later can work (queue it, do not fail the number). */
  retryable: boolean;
  /** About the business account, not this customer: pause instead of failing everyone. */
  accountLevel: boolean;
};

const META_ERRORS: Record<number, Omit<MetaCloudErrorInfo, 'code'>> = {
  131047: { kind: 'window_closed', message: 'The 24-hour window is closed: this customer last wrote more than 24 hours ago. Send an approved template.', retryable: false, accountLevel: false },
  131026: { kind: 'undeliverable', message: 'Message could not be delivered: the number is not on WhatsApp, has not accepted the latest WhatsApp terms, or uses an old WhatsApp version.', retryable: false, accountLevel: false },
  131049: { kind: 'marketing_limit', message: 'Meta did not deliver this marketing message: the customer already got enough marketing messages. Try again after 24 hours.', retryable: false, accountLevel: false },
  130472: { kind: 'experiment', message: 'Not delivered: this customer is in a Meta test group that does not get marketing templates right now.', retryable: false, accountLevel: false },
  131050: { kind: 'opted_out', message: 'The customer stopped marketing messages from this business on WhatsApp.', retryable: false, accountLevel: false },
  131021: { kind: 'undeliverable', message: 'The sender and the customer number are the same.', retryable: false, accountLevel: false },
  131051: { kind: 'unknown', message: 'This message type is not supported.', retryable: false, accountLevel: false },
  131052: { kind: 'media', message: 'Meta could not download the media file the customer sent.', retryable: false, accountLevel: false },
  131053: { kind: 'media', message: 'Meta could not use the media file: check its type and size.', retryable: false, accountLevel: false },
  132000: { kind: 'template', message: 'The number of values does not match the template variables.', retryable: false, accountLevel: false },
  132001: { kind: 'template', message: 'The template does not exist in this language or is not approved yet.', retryable: false, accountLevel: false },
  132005: { kind: 'template', message: 'The filled template text is too long.', retryable: false, accountLevel: false },
  132007: { kind: 'template', message: 'The template text breaks a WhatsApp policy.', retryable: false, accountLevel: false },
  132012: { kind: 'template', message: 'A template value has the wrong format.', retryable: false, accountLevel: false },
  132015: { kind: 'template', message: 'The template is paused by Meta for low quality. Edit it or use another template.', retryable: false, accountLevel: false },
  132016: { kind: 'template', message: 'The template was paused too many times and is now disabled by Meta.', retryable: false, accountLevel: false },
  132068: { kind: 'template', message: 'The flow in this template is blocked.', retryable: false, accountLevel: false },
  132069: { kind: 'template', message: 'The flow in this template is throttled.', retryable: false, accountLevel: false },
  130429: { kind: 'rate_limit', message: 'Meta rate limit reached for this number; sending again shortly.', retryable: true, accountLevel: true },
  131048: { kind: 'rate_limit', message: 'Meta slowed this number down because of spam reports; sending again later.', retryable: true, accountLevel: true },
  131056: { kind: 'rate_limit', message: 'Too many messages to this customer in a short time; sending again shortly.', retryable: true, accountLevel: false },
  80007: { kind: 'rate_limit', message: 'The WhatsApp account reached its rate limit; sending again shortly.', retryable: true, accountLevel: true },
  4: { kind: 'rate_limit', message: 'The Meta app reached its rate limit; sending again shortly.', retryable: true, accountLevel: true },
  131042: { kind: 'payment', message: 'Meta did not send the message: there is a payment problem on the WhatsApp account. Fix the payment method in WhatsApp Manager.', retryable: true, accountLevel: true },
  131031: { kind: 'account', message: 'The WhatsApp account is locked by Meta. Check WhatsApp Manager.', retryable: true, accountLevel: true },
  131045: { kind: 'account', message: 'The number is not registered for the Cloud API. Reconnect it.', retryable: true, accountLevel: true },
  133010: { kind: 'account', message: 'The number is not registered for the Cloud API. Reconnect it.', retryable: true, accountLevel: true },
  131057: { kind: 'account', message: 'The WhatsApp account is in maintenance mode; sending again shortly.', retryable: true, accountLevel: true },
  368: { kind: 'account', message: 'The WhatsApp account is temporarily blocked for policy violations.', retryable: true, accountLevel: true },
  190: { kind: 'auth', message: 'The Meta connection expired. Reconnect the WhatsApp number.', retryable: true, accountLevel: true },
  10: { kind: 'auth', message: 'The Meta connection has no permission for this number. Reconnect it.', retryable: true, accountLevel: true },
  200: { kind: 'auth', message: 'The Meta connection has no permission for this number. Reconnect it.', retryable: true, accountLevel: true },
  131000: { kind: 'unknown', message: 'Meta could not send the message. Try again.', retryable: true, accountLevel: false },
};

/** Readable class + text for a Cloud API error code (send error or `statuses[].errors[]`). */
export function classifyMetaCloudError(
  code: unknown,
  detail?: string | null,
): MetaCloudErrorInfo {
  const n = Number(code);
  const known = Number.isFinite(n) ? META_ERRORS[n] : undefined;
  if (known) return { code: n, ...known };
  const text = String(detail || '').trim();
  if (Number.isFinite(n) && n >= 132000 && n < 133000) {
    return { code: n, kind: 'template', message: text || 'Meta rejected the template send.', retryable: false, accountLevel: false };
  }
  return {
    code: Number.isFinite(n) ? n : null,
    kind: 'unknown',
    message: text || 'Meta could not send the message.',
    retryable: false,
    accountLevel: false,
  };
}

/** Error info from an axios error thrown by a Graph call. */
export function metaCloudErrorFromException(error: any): MetaCloudErrorInfo {
  const err = error?.response?.data?.error;
  const detail = err?.error_data?.details || err?.error_user_msg || err?.message || error?.message;
  const info = classifyMetaCloudError(err?.code, detail);
  if (info.kind === 'unknown' && error?.response?.status === 429) {
    return { ...info, kind: 'rate_limit', retryable: true, accountLevel: true };
  }
  // No answer from Meta at all (network): the message may or may not have gone.
  return info;
}

/** Error info from one webhook `statuses[]` item with status "failed". */
export function metaCloudErrorFromStatus(status: any): MetaCloudErrorInfo {
  const first = (status?.errors || [])[0] || {};
  return classifyMetaCloudError(
    first.code,
    first.error_data?.details || first.title || first.message,
  );
}
