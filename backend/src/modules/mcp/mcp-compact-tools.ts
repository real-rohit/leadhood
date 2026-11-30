import type { McpActor } from './mcp-tool.util.js';

/**
 * ChatGPT stops right after OAuth when tools/list is too big: with ~1,700 tools
 * (≈1.4 MB, more with the organization argument) it gets its token, calls
 * initialize once and never comes back. Clients like that get a small surface
 * instead: the tools people use most, plus find_tools (search the whole
 * catalog, with schemas) and use_tool (run any tool by name). Every tool can
 * still be called by its own name too.
 */
export const COMPACT_TOOL_CLIENTS = new Set(['chatgpt']);

export const FIND_TOOLS_TOOL = 'find_tools';
export const USE_TOOL_TOOL = 'use_tool';

export function usesCompactTools(actor: Pick<McpActor, 'clientType'>) {
  return COMPACT_TOOL_CLIENTS.has(String(actor.clientType || ''));
}

/** Listed directly for compact clients (most used over the last 30 days, plus the guides). */
export const COMPACT_CORE_TOOLS: readonly string[] = [
  'list_capabilities',
  'get_flow_building_guide',
  'get_forms_ai_guide',
  // Leads
  'get_lead',
  'search_leads',
  'update_lead',
  'create_lead',
  'add_lead_note',
  'assign_lead',
  'set_lead_field_values',
  'set_lead_ai_status',
  'list_lead_stages',
  'get_lead_calls',
  'get_leads_overview',
  'get_cold_leads',
  'ai_filter_leads',
  'update_lead_nurture',
  // Inbox / WhatsApp
  'get_messages',
  'get_conversation',
  'get_conversation_notes',
  'search_conversations',
  'get_conversation_facets',
  'update_conversation_labels',
  'add_internal_note',
  'send_message',
  'block_conversation',
  'pause_ai',
  'resume_ai',
  'list_whatsapp_groups',
  'get_whatsapp_groups_digest',
  'get_whatsapp_group_messages',
  'get_whatsapp_group_message_image',
  'list_whatsapp_instances',
  'broadcast_template',
  // Customers, products, catalog
  'search_customers',
  'search_products',
  'create_product',
  'update_product',
  'list_products_missing_media',
  'send_marketing_material',
  // Tasks, follow-ups, team
  'list_tasks',
  'create_task',
  'update_task',
  'complete_task',
  'get_task_facets',
  'get_my_work',
  'list_followups',
  'create_followup',
  'complete_followup',
  'list_team',
  'list_members',
  'get_team_pulse_details',
  'get_scoreboard',
  'list_work_targets',
  'get_agent_activity',
  'get_agent_activity_details',
  // Calls
  'get_calls_list',
  'get_calls_summary',
  'get_call_recordings_report',
  // Operations / flows
  'list_ops_forms',
  'get_ops_form',
  'describe_form_for_ai',
  'parse_form_values',
  'messages_to_form_entries',
  'list_ops_form_submissions',
  'get_ops_form_submission',
  'submit_ops_form',
  'update_ops_form_submission',
  'query_ops_answers',
  'search_blocks',
  'get_block_journey',
  'get_production_board',
  'list_factory_tasks',
  'get_chain_records',
  'preview_flow_blueprint',
  'apply_flow_blueprint',
  // Buy leads, ads, AI
  'evaluate_buyleads',
  'list_buylead_decisions',
  'get_buylead_settings',
  'get_meta_ads_dashboard',
  'get_meta_ads_attributions',
  'get_ai_monitoring',
  'list_ai_behavior_rules',
  'list_ai_mistakes',
  // Dashboards
  'list_custom_dashboards',
  'get_custom_dashboard',
  'create_custom_dashboard',
  'update_custom_dashboard',
];

export const FIND_TOOLS_DEF = {
  name: FIND_TOOLS_TOOL,
  description:
    'Search all Leadhood tools (there are many more than the ones listed here: vendors, proformas, broadcasts, email, social posts, video studio, settings, reports…). Give a few words for what you want to do; you get the matching tool names, what they do and their input schemas. Then call the tool by its name, or through use_tool.',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description:
          'What you want to do, in a few words (e.g. "create proforma invoice", "vendor prices", "schedule instagram post").',
      },
      limit: {
        type: 'integer',
        description: 'How many tools to return (1-25, default 10).',
      },
    },
    required: ['query'],
  },
  annotations: { readOnlyHint: true },
};

export const USE_TOOL_DEF = {
  name: USE_TOOL_TOOL,
  description:
    'Run any Leadhood tool by its name (find it first with find_tools). Pass the tool name and its arguments exactly as its input schema says. The same permissions and confirmations apply as calling the tool directly.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Tool name from find_tools.' },
      arguments: {
        type: 'object',
        description: "The tool's arguments, as in its input schema.",
        additionalProperties: true,
      },
    },
    required: ['name'],
  },
  annotations: { readOnlyHint: false, openWorldHint: false },
};

type ListedTool = {
  name: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: unknown;
};

/** The tools/list a compact client sees: its core tools that are visible to it, plus the two gateways. */
export function compactToolList<T extends ListedTool>(visible: T[]) {
  const core = new Set(COMPACT_CORE_TOOLS);
  return [
    FIND_TOOLS_DEF,
    USE_TOOL_DEF,
    ...visible.filter((t) => core.has(t.name)),
  ];
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);

/** Simple keyword ranking: name hits count most, then description hits. */
export function searchTools<T extends ListedTool>(
  tools: T[],
  query: string,
  limit = 10,
): T[] {
  const q = words(query).map((w) => w.replace(/(ies|es|s)$/, ''));
  if (!q.length) return [];
  const scored = tools
    .map((t) => {
      const name = t.name.toLowerCase();
      const desc = String(t.description || '').toLowerCase();
      let score = 0;
      for (const w of q) {
        if (name.includes(w)) score += 5;
        if (desc.includes(w)) score += 1;
      }
      if (name === query.trim().toLowerCase()) score += 50;
      return { t, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name));
  return scored.slice(0, Math.max(1, Math.min(25, limit))).map((x) => x.t);
}
