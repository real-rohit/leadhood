/**
 * Channel recipient extractors (plan §4): which customer, vendor or address a T3 / T4 tool call
 * reaches, on which channel, with which text. The gate (WS1) calls `extractSendChecks(tool, args)`
 * (or `CustomerSendGuardService.checkTool`) and runs the guard once per returned check.
 *
 * Arg names follow the MCP input schemas (mcp-tools.catalog.ts, mcp-coverage.tools.ts,
 * mcp-email.tools.ts, mcp-social-comments.tools.ts, mcp-vendor-suite.tools.ts,
 * mcp-documents.tools.ts). A tool missing here sends nothing to a customer, or is not tiered T3/T4.
 * Pure: no Nest, no database.
 */
import type { SendChannel, SendRecipient } from '../contracts.js';

/** The part of a `CustomerSendCheck` that comes from the tool call itself. */
export interface ExtractedSendCheck {
  tool: string;
  channel: SendChannel;
  recipients: SendRecipient[];
  text?: string | null;
  templateId?: string | null;
  instanceId?: string | null;
  /** Ids the guard must resolve to a lead first (a follow-up, a proforma, a comment …). */
  lookup?: { kind: SendLookupKind; id: string };
}

export type SendLookupKind =
  | 'followup'
  | 'proforma'
  | 'social_comment'
  | 'vendor_outreach_task'
  | 'message'
  /** A trade deal → its customer; `trade_deal_vendor` → its chosen vendor. */
  | 'trade_deal'
  /** Trading deal → its customer (lead + chat) or its chosen vendor. */
  | 'trade_deal_customer'
  | 'trade_deal_vendor';

const str = (args: Record<string, unknown>, key: string): string | null => {
  const v = args[key];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
};

const strList = (args: Record<string, unknown>, key: string): string[] => {
  const v = args[key];
  if (Array.isArray(v))
    return v
      .filter((x): x is string => typeof x === 'string' && !!x.trim())
      .map((x) => x.trim());
  return typeof v === 'string' && v.trim() ? [v.trim()] : [];
};

const conv = (args: Record<string, unknown>): SendRecipient[] => {
  const conversationId = str(args, 'conversationId');
  const leadId = str(args, 'leadId');
  return conversationId || leadId ? [{ conversationId, leadId }] : [];
};

/** Tools that message a customer or vendor, or publish (T3 / T4), mapped to their checks. */
export const SEND_GUARD_TOOLS: readonly string[] = [
  'send_message',
  'send_whatsapp_template',
  'send_proforma',
  'send_product_message',
  'send_marketing_material',
  'send_email',
  'send_mailbox_email',
  'reply_social_comment',
  'force_followup',
  'retry_failed_message',
  'send_vendor_outreach_request',
  'create_followup',
  'update_followup',
  'schedule_lead_followup',
  'broadcast_template',
  'create_broadcast',
  'start_broadcast',
  'resume_broadcast',
  'retry_broadcast_failed',
  'bulk_nudge_cold_leads',
  // Trading desk part A (mcp-trading-sourcing.tools.ts): the text is decided by code, not the model.
  'send_rfq',
  'send_customer_quote',
  'relay_question',
  'negotiate',
  // Trading desk part B (mcp-trading-close.tools.ts).
  'reconfirm_vendor',
  'close_deal',
  'update_trade_shipment',
];

/** Tools whose allowed checks count toward the per-lead and per-employee caps (D3: create_followup counts). */
export const COUNTED_SEND_TOOLS: readonly string[] = SEND_GUARD_TOOLS.filter(
  (t) =>
    ![
      'create_broadcast',
      'start_broadcast',
      'resume_broadcast',
      'retry_broadcast_failed',
      'broadcast_template',
      'bulk_nudge_cold_leads',
    ].includes(t),
);

export function isSendGuardTool(tool: string): boolean {
  return SEND_GUARD_TOOLS.includes(tool);
}

/**
 * The checks one tool call needs. Empty for a tool that reaches no customer (the guard allows it).
 * A call with two outputs (a public comment reply plus a private message) gives two checks.
 */
export function extractSendChecks(
  tool: string,
  args: Record<string, unknown> | null | undefined,
): ExtractedSendCheck[] {
  const a = args ?? {};
  switch (tool) {
    case 'send_message':
      return [
        {
          tool,
          channel: 'whatsapp',
          recipients: conv(a),
          text: str(a, 'content'),
          instanceId: str(a, 'fromInstanceId'),
        },
      ];
    case 'send_whatsapp_template':
      return [
        {
          tool,
          channel: 'whatsapp_template',
          recipients: conv(a),
          templateId: str(a, 'templateId'),
        },
      ];
    case 'send_product_message':
      // A product card: price and details come from the catalogue, not the model.
      return [{ tool, channel: 'whatsapp', recipients: conv(a), text: null }];
    case 'send_marketing_material':
      return [
        {
          tool,
          channel: 'whatsapp',
          recipients: conv(a),
          text: str(a, 'message'),
        },
      ];
    case 'send_proforma': {
      const proformaId = str(a, 'proformaId');
      return [
        {
          tool,
          channel: 'whatsapp',
          recipients: conv(a),
          text: str(a, 'message'),
          ...(proformaId && !str(a, 'conversationId')
            ? { lookup: { kind: 'proforma' as const, id: proformaId } }
            : {}),
        },
      ];
    }
    case 'retry_failed_message': {
      const messageId = str(a, 'messageId');
      return [
        {
          tool,
          channel: 'whatsapp',
          recipients: conv(a),
          text: null,
          ...(messageId
            ? { lookup: { kind: 'message' as const, id: messageId } }
            : {}),
        },
      ];
    }
    case 'send_email': {
      const leadId = str(a, 'leadId');
      const to = str(a, 'to');
      return [
        {
          tool,
          channel: 'email',
          recipients: leadId || to ? [{ leadId, email: to }] : [],
          text: [str(a, 'subject'), str(a, 'text')].filter(Boolean).join('\n'),
        },
      ];
    }
    case 'send_mailbox_email': {
      const to = [...strList(a, 'to'), ...strList(a, 'cc')];
      return [
        {
          tool,
          channel: 'email',
          recipients: to.map((email) => ({ email })),
          text: [str(a, 'subject'), str(a, 'text')].filter(Boolean).join('\n'),
        },
      ];
    }
    case 'reply_social_comment': {
      const commentId = str(a, 'commentId');
      const lookup = commentId
        ? { kind: 'social_comment' as const, id: commentId }
        : undefined;
      const out: ExtractedSendCheck[] = [];
      if (str(a, 'publicText') || !str(a, 'privateText')) {
        out.push({
          tool,
          channel: 'social_reply',
          recipients: [],
          text: str(a, 'publicText'),
          lookup,
        });
      }
      if (str(a, 'privateText')) {
        out.push({
          tool,
          channel: 'instagram',
          recipients: [],
          text: str(a, 'privateText'),
          lookup,
        });
      }
      return out;
    }
    case 'force_followup':
    case 'create_followup':
    case 'schedule_lead_followup':
      return [
        {
          tool,
          channel: 'followup',
          recipients: conv(a),
          text: str(a, 'plannedMessage') ?? str(a, 'message'),
        },
      ];
    case 'update_followup': {
      const followupId = str(a, 'followupId');
      return [
        {
          tool,
          channel: 'followup',
          recipients: [],
          text: str(a, 'plannedMessage'),
          ...(followupId
            ? { lookup: { kind: 'followup' as const, id: followupId } }
            : {}),
        },
      ];
    }
    case 'send_vendor_outreach_request': {
      const taskId = str(a, 'taskId');
      return [
        {
          tool,
          channel: 'vendor_outreach',
          recipients: [],
          text: str(a, 'text'),
          ...(taskId
            ? { lookup: { kind: 'vendor_outreach_task' as const, id: taskId } }
            : {}),
        },
      ];
    }
    case 'broadcast_template':
      return [
        {
          tool,
          channel: 'broadcast',
          recipients: strList(a, 'leadIds').map((leadId) => ({ leadId })),
          text: str(a, 'content'),
          templateId: str(a, 'templateName'),
          instanceId: str(a, 'whatsappInstanceId'),
        },
      ];
    case 'create_broadcast':
      return [
        {
          tool,
          channel: 'broadcast',
          recipients: [],
          text: str(a, 'messageBody'),
          templateId: str(a, 'templateName'),
          instanceId: str(a, 'whatsappInstanceId'),
        },
      ];
    case 'start_broadcast':
    case 'resume_broadcast':
    case 'retry_broadcast_failed':
    case 'bulk_nudge_cold_leads':
      return [{ tool, channel: 'broadcast', recipients: [], text: null }];
    case 'send_rfq':
      return [
        {
          tool,
          channel: 'vendor_outreach',
          recipients: strList(a, 'vendorLeadIds').map((leadId) => ({ leadId })),
          text: null,
        },
      ];
    case 'send_customer_quote':
    case 'relay_question':
    case 'negotiate': {
      const dealId = str(a, 'dealId');
      const kind = tool === 'negotiate' && str(a, 'side') === 'vendor' ? ('trade_deal_vendor' as const) : ('trade_deal' as const);
      return [
        {
          tool,
          channel: kind === 'trade_deal_vendor' ? 'vendor_outreach' : 'whatsapp',
          recipients: [],
          text: null,
          ...(dealId ? { lookup: { kind, id: dealId } } : {}),
        },
      ];
    }
    case 'reconfirm_vendor':
    case 'close_deal': {
      const dealId = str(a, 'dealId');
      const vendor = tool === 'reconfirm_vendor';
      // A recorded vendor reply sends nothing.
      if (vendor && a.vendorReply && typeof a.vendorReply === 'object') return [];
      return [
        {
          tool,
          channel: vendor ? 'vendor_outreach' : 'whatsapp',
          recipients: [],
          text: null,
          ...(dealId ? { lookup: { kind: vendor ? ('trade_deal_vendor' as const) : ('trade_deal_customer' as const), id: dealId } } : {}),
        },
      ];
    }
    case 'update_trade_shipment': {
      const dealId = str(a, 'dealId');
      const action = str(a, 'action');
      if (action === 'transport' || (action === 'complaint' && a.notifyCustomer !== true) || (action === 'tracking' && a.notifyCustomer !== true)) return [];
      if (action === 'transport_rfq') {
        const ids = strList(a, 'transporterLeadIds');
        return [{ tool, channel: 'vendor_outreach', recipients: ids.map((leadId) => ({ leadId })), text: null }];
      }
      const vendor = action === 'request_qc';
      return [
        {
          tool,
          channel: vendor ? 'vendor_outreach' : 'whatsapp',
          recipients: [],
          text: str(a, 'note'),
          ...(dealId ? { lookup: { kind: vendor ? ('trade_deal_vendor' as const) : ('trade_deal_customer' as const), id: dealId } } : {}),
        },
      ];
    }
    default:
      return [];
  }
}
