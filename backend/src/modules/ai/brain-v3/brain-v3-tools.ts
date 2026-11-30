import { closeObjectSchemas } from '../providers/claude.provider.js';
import type { BrainConfig, HandbookTopic } from './contracts.js';
import { RATE_REQUEST_TOOL } from './rate-request.util.js';
import {
  RECORD_VENDOR_OFFERING,
  RECORD_VENDOR_OFFERING_DESCRIPTION,
  RECORD_VENDOR_OFFERING_SCHEMA,
  toolAllowedInMode,
} from './brain-v3-turn-mode.util.js';

/** Claude tool definition (strict: the arguments always match the schema). */
export interface ClaudeToolDef {
  name: string;
  description: string;
  input_schema: Record<string, any>;
  strict?: boolean;
}

export const SEND_REPLY_TOOL = 'send_reply';
export const HANDBOOK_TOOL = 'look_up_handbook';

/** Tools that change something (lead, tasks, PIs, follow-ups, chat). Shadow mode never runs them. */
export const BRAIN_V3_WRITE_TOOLS = new Set([
  'update_lead_info',
  'save_lead_memory',
  'draft_proforma',
  'send_catalog_products',
  'share_marketing_material',
  'schedule_followup',
  'escalate_to_human',
  'record_vendor_offering',
]);

const STAGES = [
  'open',
  'discover',
  'recommend',
  'prove',
  'objection',
  'negotiate',
  'close',
  'after',
];

export interface ToolSetOptions {
  config: BrainConfig;
  /** Org setting aiDraftProforma. */
  draftProforma: boolean;
  /** Org setting aiSendCatalogProducts on a WhatsApp chat (per-chat availability is checked when called). */
  catalogCards: boolean;
  /** The marketing library is available (the per-turn candidates go in the uncached prompt block). */
  marketing: boolean;
  categories: string[];
  colors: string[];
  /** P3 policy store present: the model gets work_out_price_offer (code picks the number). */
  negotiation?: boolean;
  /** F4: rate requests on (Settings → AI → Chat brain v3 → Rate on request); the model gets request_rate. */
  rateRequests?: boolean;
  /** F7: vendor / support turns get their own tool set (sell = the full set). */
  turnKind?: 'sell' | 'vendor' | 'support';
}

function strictTool(
  name: string,
  description: string,
  schema: Record<string, any>,
): ClaudeToolDef {
  return {
    name,
    description,
    input_schema: closeObjectSchemas({ type: 'object', ...schema }),
    strict: true,
  };
}

/**
 * The v3 tool set, in a fixed order with fixed descriptions (the list is part of the cached prefix;
 * only switches the org changes rarely add or remove a tool). Handlers are the existing reply-path
 * handlers (brain-v3-tool-runner.ts).
 */
export function buildBrainTools(o: ToolSetOptions): ClaudeToolDef[] {
  const tools: ClaudeToolDef[] = [];
  tools.push(
    strictTool(
      'search_products',
      'Search our catalogue: real products with photos and exact rates. Call it before you name any product or rate, before you say we do not have something, and when the customer sent a photo of a product (an empty query is fine: the photo is matched). Use short product names in English letters, never chat sentences.',
      {
        properties: {
          query: {
            type: 'string',
            description: 'Short product or block name (1-3 words), or empty.',
          },
          category: {
            type: 'string',
            description: 'Catalogue category, exact value, or empty.',
            ...(o.categories.length && o.categories.length <= 40
              ? { enum: ['', ...o.categories] }
              : {}),
          },
          color: {
            type: 'string',
            description: 'Catalogue colour, exact value, or empty.',
            ...(o.colors.length && o.colors.length <= 30
              ? { enum: ['', ...o.colors] }
              : {}),
          },
          maxPrice: {
            type: 'number',
            description:
              'Budget: highest rate per unit the customer wants. 0 when none.',
          },
          minPrice: {
            type: 'number',
            description: 'Lowest rate of a budget range. 0 when none.',
          },
          cheapest: {
            type: 'boolean',
            description:
              'true when the customer asks for the cheapest options.',
          },
          exclude: {
            type: 'array',
            items: { type: 'string' },
            description: 'Product names the customer turned down.',
          },
          showAgain: {
            type: 'boolean',
            description:
              'true only when the customer asks to see again what we already sent.',
          },
        },
        required: ['query'],
      },
    ),
  );
  if (o.config.handbook.length) {
    tools.push(
      strictTool(
        HANDBOOK_TOOL,
        'Read one handbook topic: how this business works (freight, sizes, payment, visits, video calls, export and the other topics listed in the prompt). Use it whenever the answer depends on our procedure or numbers.',
        {
          properties: {
            topic: {
              type: 'string',
              enum: o.config.handbook.map((t) => t.topic),
              description: 'Topic key.',
            },
          },
          required: ['topic'],
        },
      ),
    );
  }
  // Same schema for every lead (the cached prefix is shared by the whole org): the fields this lead
  // still needs are listed in the per-turn prompt block, the model passes key / value pairs.
  tools.push(
    strictTool(
      'update_lead_info',
      'Save what the customer told us for the lead fields listed under [LEAD FIELDS] in the prompt (only what they actually said). Value __DECLINED__ when they refused to say, __NOT_RELEVANT__ when the field does not apply.',
      {
        properties: {
          fields: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: {
                  type: 'string',
                  description: 'Field key from [LEAD FIELDS].',
                },
                value: {
                  type: 'string',
                  description: 'The value, as the customer said it.',
                },
              },
              required: ['key', 'value'],
            },
          },
        },
        required: ['fields'],
      },
    ),
  );
  tools.push(
    strictTool(
      'save_lead_memory',
      'Save one useful fact about this customer that is not a lead field (referral source, site detail, who decides). Context-rich key, short value.',
      {
        properties: {
          key: {
            type: 'string',
            description: 'Context-rich label, e.g. referral_source.',
          },
          value: {
            type: 'string',
            description: 'The fact, as the customer said it.',
          },
        },
        required: ['key', 'value'],
      },
    ),
  );
  if (o.draftProforma) {
    tools.push(
      strictTool(
        'draft_proforma',
        'Make a DRAFT proforma invoice from catalogue products for our team to check and send. Use productIds from search_products; rates come from the catalogue. Nothing is sent to the customer; never say it was sent.',
        {
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  productId: { type: 'string' },
                  quantity: { type: 'number' },
                  unit: { type: 'string' },
                },
                required: ['productId', 'quantity', 'unit'],
              },
            },
            note: { type: 'string', description: 'Short note for the team.' },
          },
          required: ['items', 'note'],
        },
      ),
    );
  }
  if (o.catalogCards) {
    tools.push(
      strictTool(
        'send_catalog_products',
        'Send products as WhatsApp catalogue cards the customer can add to a cart. productIds from search_products (1-10).',
        {
          properties: {
            productIds: { type: 'array', items: { type: 'string' } },
            text: {
              type: 'string',
              description: 'One short line shown with the cards.',
            },
          },
          required: ['productIds', 'text'],
        },
      ),
    );
  }
  if (o.marketing) {
    tools.push(
      strictTool(
        'share_marketing_material',
        'Attach one file from [MARKETING MATERIALS] in the prompt to your reply (it is sent right after your message). Pass its alias, e.g. "M1". Never when that list says none.',
        {
          properties: {
            materialId: {
              type: 'string',
              description: 'Alias from [MARKETING MATERIALS], e.g. "M1".',
            },
          },
          required: ['materialId'],
        },
      ),
    );
  }
  tools.push(
    strictTool(
      'schedule_followup',
      'Schedule a follow-up at a time the customer named ("kal batata hu", "call me at 5"). Does not stop the chat.',
      {
        properties: {
          whenText: {
            type: 'string',
            description:
              "When, in the customer's words (server resolves the date).",
          },
          reason: { type: 'string', description: 'What the customer said.' },
        },
        required: ['whenText', 'reason'],
      },
    ),
  );
  if (o.negotiation) {
    tools.push(
      strictTool(
        'work_out_price_offer',
        "Call it whenever the customer asks for a lower price, a discount or names their own price for a product from search_products. It returns the only price you may say now (worked out from the owner's limits) and how to say it. Never name a discounted price without it.",
        {
          properties: {
            productId: {
              type: 'string',
              description: 'id of the product from search_products.',
            },
            askPrice: {
              type: 'number',
              description:
                'Price per unit the customer named. 0 when they named none.',
            },
            askPercent: {
              type: 'number',
              description: 'Percent off the customer asked for. 0 when none.',
            },
            tradeOffered: {
              type: 'boolean',
              description:
                'true when the customer offers something back: bigger quantity, quick confirmation, advance.',
            },
          },
          required: ['productId', 'askPrice', 'askPercent', 'tradeOffered'],
        },
      ),
    );
  }
  if (o.rateRequests) {
    tools.push(
      strictTool(
        RATE_REQUEST_TOOL,
        'Ask the team for the rate of lots whose basePrice is "Price on Request" (or a figure no source gives). The team gets a task; the chat stays with you, so keep answering the customer\'s other questions. Call it once per turn with every such lot, after search_products, and say in your reply that the team will share the rate for this lot. Not a hand-over: leave send_reply handover false for this.',
        {
          properties: {
            productIds: {
              type: 'array',
              items: { type: 'string' },
              description:
                'ids from search_products of the lots that need a rate.',
            },
            quantity: {
              type: 'string',
              description:
                'Quantity with unit as the customer gave it, or empty.',
            },
            city: {
              type: 'string',
              description:
                'Delivery city / site as the customer gave it, or empty.',
            },
            use: {
              type: 'string',
              description:
                'Where or what it is for, as the customer said, or empty.',
            },
            note: {
              type: 'string',
              description:
                'Anything else the team needs for the quote, or empty.',
            },
          },
          required: ['productIds', 'quantity', 'city', 'use', 'note'],
        },
      ),
    );
  }
  tools.push(
    strictTool(
      'escalate_to_human',
      `Hand this chat to a person on our team now (they get a task with your reason). Use it when the customer asks for a person, is upset, wants to confirm an order or pay, keeps pushing past the price limit, or needs something only a person can do.${o.rateRequests ? ' A rate that is on request is not a reason: use request_rate.' : ''} Still call send_reply after it with a short line that the team will take it from here.`,
      {
        properties: {
          reason: {
            type: 'string',
            description: 'Why, in one line, for the team.',
          },
        },
        required: ['reason'],
      },
    ),
  );
  if (o.turnKind === 'vendor') {
    tools.push(
      strictTool(
        RECORD_VENDOR_OFFERING,
        RECORD_VENDOR_OFFERING_DESCRIPTION,
        RECORD_VENDOR_OFFERING_SCHEMA,
      ),
    );
  }
  tools.push(
    strictTool(
      SEND_REPLY_TOOL,
      'Finish the turn: the messages the customer gets. Call it exactly once, last. stage and move are private notes for the team and are never sent.',
      {
        properties: {
          stage: {
            type: 'string',
            enum: STAGES,
            description: 'Where this chat stands now.',
          },
          move: {
            type: 'string',
            description:
              'The one move this message makes (private, a few words). Start with "no reply:" when you send no message on purpose.',
          },
          messages: {
            type: 'array',
            items: { type: 'string' },
            description:
              '1-3 short WhatsApp messages in the customer\'s language. Empty only when nothing should be sent (an ok / thanks / sticker that needs no answer); then move starts with "no reply:".',
          },
          photoProductIds: {
            type: 'array',
            items: { type: 'string' },
            description:
              'ids from search_products whose photos go with this reply (best first), or empty.',
          },
          questionsAnswered: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Each question the customer asked this turn, in a few words, that the messages answer.',
          },
          handover: {
            type: 'boolean',
            description: o.rateRequests
              ? 'true only when a person must take over the whole chat after this message. A rate on request, a unit to confirm or a fact the team will add later is not a hand-over (use request_rate and keep the chat).'
              : 'true when a person must take over after this message.',
          },
          handoverReason: {
            type: 'string',
            description: 'Why, for the team. Empty when handover is false.',
          },
        },
        required: [
          'stage',
          'move',
          'messages',
          'photoProductIds',
          'questionsAnswered',
          'handover',
          'handoverReason',
        ],
      },
    ),
  );
  // F7: a vendor or support turn keeps only its own tools (no product, price or sales tools).
  const kind = o.turnKind ?? 'sell';
  return kind === 'sell'
    ? tools
    : tools.filter((t) => toolAllowedInMode(t.name, kind));
}

/** look_up_handbook: the topic body, or the list of keys when the topic is unknown. */
export function lookUpHandbook(
  handbook: HandbookTopic[],
  topic: unknown,
): { ok: boolean; content: string } {
  const key = (typeof topic === 'string' ? topic : '').trim().toLowerCase();
  const hit = handbook.find((t) => t.topic.toLowerCase() === key);
  if (hit) return { ok: true, content: `${hit.title}\n${hit.body}` };
  return {
    ok: false,
    content: `Unknown topic. Topics: ${handbook.map((t) => t.topic).join(', ')}`,
  };
}

/**
 * update_lead_info pairs → the {data: {...}} the existing handler takes, with numbers and yes / no
 * turned back into the field's own type. Keys the lead does not need are dropped.
 */
export function leadInfoArgs(
  input: Record<string, any> | null | undefined,
  properties: Record<string, any>,
): { data: Record<string, unknown>; dropped: string[] } {
  const data: Record<string, unknown> = {};
  const dropped: string[] = [];
  const pairs = Array.isArray(input?.fields) ? input.fields : [];
  for (const p of pairs) {
    const key = typeof p?.key === 'string' ? p.key.trim() : '';
    const raw = typeof p?.value === 'string' ? p.value.trim() : '';
    if (!key || !raw) continue;
    const prop = properties[key];
    if (!prop) {
      dropped.push(key);
      continue;
    }
    const type = Array.isArray(prop.type)
      ? prop.type.find((t: string) => t !== 'null')
      : prop.type;
    if (raw === '__DECLINED__' || raw === '__NOT_RELEVANT__') data[key] = raw;
    else if (
      (type === 'number' || type === 'integer') &&
      Number.isFinite(Number(raw.replace(/,/g, '')))
    ) {
      data[key] = Number(raw.replace(/,/g, ''));
    } else if (
      type === 'boolean' &&
      /^(true|false|yes|no|haan|nahi)$/i.test(raw)
    )
      data[key] = /^(true|yes|haan)$/i.test(raw);
    else if (type === 'array')
      data[key] = raw
        .split(',')
        .map((x: string) => x.trim())
        .filter(Boolean);
    else data[key] = raw;
  }
  return { data, dropped };
}

/** [LEAD FIELDS] block for the per-turn prompt: what update_lead_info may save for this lead. */
export function leadFieldsBlock(properties: Record<string, any>): string {
  const keys = Object.keys(properties);
  if (!keys.length) return '';
  return keys
    .map((k) => {
      const p = properties[k] || {};
      const type = Array.isArray(p.type)
        ? p.type.filter((t: string) => t !== 'null').join('/')
        : p.type;
      const options = Array.isArray(p.enum)
        ? `; one of: ${p.enum.filter((x: unknown) => x !== null).join(', ')}`
        : '';
      return `- ${k}${type ? ` (${type})` : ''}${p.description ? `: ${String(p.description).slice(0, 160)}` : ''}${options}`;
    })
    .join('\n');
}
