/**
 * Lead Routing Rules tools — who gets a new / escalated lead.
 * Dispatched by McpRoutingExecutor (mcp-routing.executor.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (description: string, items: Record<string, unknown> = { type: 'string' }) => ({
  type: 'array',
  description,
  items,
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: false, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const FILTER = {
  type: 'object',
  additionalProperties: true,
  description:
    'A lead filter, same params as the Leads page / search_leads. Empty {} = every lead. Keys (values are strings, CSV = any of): ' +
    'instanceId = lead source ids from list_lead_sources (each WhatsApp number / IG / FB page, indiamart, import, manual, meta_form, meta_ctwa); ' +
    'phoneCountryCode = calling codes e.g. "91" or "971,1" ("__na__" = no phone); ' +
    'leadType, segmentId (lead type ids), stageId, priority (urgent,high,medium,low), tag, productId, engagementStatusId, intentId, hasBudget ("true"), metaAdId, metaCampaignId, adIntent (ad lead score band: hot, warm, cold); ' +
    'filters = AI Smart Filter spec for anything else (city, budget, sqft, custom lead fields…): get it from ai_filter_leads with execute=false and pass its filterSpec here as an object or JSON string.',
};

const RULE_FIELDS = {
  name: S('Short human name, e.g. "+91 escalations → Agent A"'),
  triggers: A('When the rule is checked: lead_created (new lead from any channel: chat, IndiaMART, Meta ads, manual), escalated (AI hands the chat to a human) and/or stage_changed (a person moves the lead to another stage — lead edit, pipeline drag, mobile app; the rule sees the NEW stage, so pair it with a stageId when-filter) and/or ad_hot_lead (the score of a Meta ad lead became hot for the first time — see get_ad_lead_scores; use it to hand hot ad leads to your best closer). Default ["lead_created"].'),
  whenFilter: FILTER,
  unlessFilter: {
    ...FILTER,
    description:
      'Leads matching this are EXCLUDED (use it for NOT: "non +91" = whenFilter {} + unlessFilter {"phoneCountryCode":"91"}). ' +
      FILTER.description,
  },
  schedule: {
    type: 'object',
    description:
      'Optional time window in the org timezone: {days:[0-6] (0=Sunday), from:"HH:mm", to:"HH:mm"} (window may cross midnight). Omit = always.',
    properties: { days: A('0=Sunday … 6=Saturday', { type: 'number' }), from: S('HH:mm'), to: S('HH:mm') },
  },
  assignUserIds: A('Agent user ids (from list_team). One id = always that agent; several = a pool.'),
  strategy: S('Pool split: round_robin (default) | least_loaded (fewest open leads)'),
  overrideOwner: B(
    'Move the lead even if someone already owns it (incl. the WhatsApp number owner). Default: false for lead_created rules (owner wins), true for escalated and stage_changed rules.',
  ),
  enabled: B('On/off (default on)'),
};

export const MCP_ROUTING_TOOLS: McpToolDef[] = [
  tool(
    'list_routing_rules',
    'leads.read',
    'Lead Routing Rules — the ONLY correct way to make leads go to specific agents automatically (by source, country, city, lead type, budget, time…). ' +
      'Returns rules in order (first match wins), their triggers, filters, agents, hit counts and the rules of the game. ' +
      'For any request like "IndiaMART and Meta leads → <agent>", "+91 escalations → <agent A>, others → <agent B>", "night leads → night team": ' +
      'create/update routing rules here. NEVER build scheduled tasks or loops that reassign leads after the fact — rules act instantly at lead creation / escalation. ' +
      'Workflow: list_lead_sources / list_team for ids → preview_routing_rule → create_routing_rule → test_routing_rule on a real lead.',
    obj({}),
    READ,
  ),
  tool(
    'get_routing_rule',
    'leads.read',
    'One routing rule with its filters, agents (names), schedule and hit count.',
    obj({ ruleId: S('Rule id') }, ['ruleId']),
    READ,
  ),
  tool(
    'preview_routing_rule',
    'leads.read',
    'Before saving: how many leads a when/unless filter matches (open leads now, leads created in the last 7 days) plus 5 sample leads. Use it to confirm the filter means what the user said.',
    obj({ whenFilter: FILTER, unlessFilter: RULE_FIELDS.unlessFilter }),
    READ,
  ),
  tool(
    'create_routing_rule',
    'leads.write',
    'Create a Lead Routing Rule (owner/admin/manager). Added at the bottom (lowest priority); use reorder_routing_rules to move it up. ' +
      'Examples — IndiaMART + Meta → one agent: {name, triggers:["lead_created"], whenFilter:{instanceId:"indiamart,meta_form,meta_ctwa"}, assignUserIds:[agentId]}. ' +
      '+91 escalations → agent A: {triggers:["escalated"], whenFilter:{phoneCountryCode:"91"}, assignUserIds:[agentAId]}; non-+91 escalations → agent B: {triggers:["escalated"], whenFilter:{}, unlessFilter:{phoneCountryCode:"91"}, assignUserIds:[agentBId]}. ' +
      'Confirm agents and conditions with the user, preview first, and tell the user what will happen to leads that already have an owner (overrideOwner).',
    obj(RULE_FIELDS, ['name', 'assignUserIds']),
    WRITE,
  ),
  tool(
    'update_routing_rule',
    'leads.write',
    'Change a routing rule (pass only fields to change; whenFilter/unlessFilter/schedule replace the old value). Use enabled=false to pause it.',
    obj({ ruleId: S('Rule id from list_routing_rules'), ...RULE_FIELDS }, ['ruleId']),
    WRITE,
  ),
  tool(
    'reorder_routing_rules',
    'leads.write',
    'Set rule priority: ruleIds in the new order (first = checked first). Rules not listed keep their order after these.',
    obj({ ruleIds: A('Rule ids, highest priority first') }, ['ruleIds']),
    WRITE,
  ),
  tool(
    'delete_routing_rule',
    'leads.write',
    'Delete a routing rule (leads already assigned keep their agent). Requires confirm=true.',
    obj({ ruleId: S('Rule id'), confirm: B('Must be true') }, ['ruleId', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'test_routing_rule',
    'leads.read',
    'Explain, for one real lead, which rule would route it and why each rule did or did not match (trigger, schedule, when, unless) and the resulting agent. Read-only; use after creating rules or when a user asks "why did this lead go to X?" (also see the lead\'s activity "Assigned to … by routing rule …").',
    obj(
      {
        leadId: S('Lead UUID'),
        trigger: S('lead_created (default) | escalated | stage_changed | ad_hot_lead'),
      },
      ['leadId'],
    ),
    READ,
  ),
  tool(
    'get_routing_rule_hits',
    'leads.read',
    'Recent leads a routing rule assigned (lead, agent, trigger, time).',
    obj({ ruleId: S('Rule id'), limit: N('Max rows (default 20, max 100)') }, ['ruleId']),
    READ,
  ),
];
