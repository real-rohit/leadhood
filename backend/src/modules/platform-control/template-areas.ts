/**
 * Platform template areas: every configurable part of an organization that a Super Admin can turn
 * into a platform template. An area is declared ONLY by the MCP tools that already manage it; the
 * fields a template may hold, the id argument and the confirm flag are read from those tools' input
 * schemas (MCP_TOOLS). Applying a template calls the same tools in the target org, so each area's
 * own validation and permission rules hold. Adding an area = one entry here.
 */
import { MCP_TOOLS, type McpToolDef } from '../mcp/mcp-tools.catalog.js';

export type TemplateAreaKind = 'item' | 'settings';

export type TemplateAreaSpec = {
  key: string;
  label: string;
  group: 'ai' | 'sales' | 'nurture' | 'catalog' | 'operations' | 'messaging' | 'team';
  /** item = each template makes one record in the org; settings = one settings object per org. */
  kind: TemplateAreaKind;
  create?: string;
  update: string;
  /** Tool that returns the record / settings (by id for items). */
  get?: string;
  /** For items without a get tool: a list tool whose result holds the record. */
  list?: string;
  /** The id argument of the update / get tool when it can not be read from the schema. */
  idArg?: string;
  /** Fields never put in a platform template (org-specific ids, people, secrets). */
  omit?: string[];
};

export const TEMPLATE_AREAS: TemplateAreaSpec[] = [
  // AI
  { key: 'ai_employee', label: 'AI employees', group: 'ai', kind: 'item', create: 'create_ai_employee', update: 'update_ai_employee', get: 'get_ai_employee', list: 'list_ai_employees', omit: ['reportsTo', 'watches'] },
  { key: 'ai_behavior_rule', label: 'AI behaviour rules', group: 'ai', kind: 'item', create: 'create_ai_behavior_rule', update: 'update_ai_behavior_rule', list: 'list_ai_behavior_rules' },
  { key: 'custom_intent', label: 'Custom intents', group: 'ai', kind: 'item', create: 'create_custom_intent', update: 'update_custom_intent', list: 'list_custom_intents' },
  { key: 'ai_orchestration_settings', label: 'AI orchestration settings', group: 'ai', kind: 'settings', update: 'update_ai_orchestration_settings', get: 'get_ai_orchestration_settings' },
  { key: 'memory_settings', label: 'AI memory settings', group: 'ai', kind: 'settings', update: 'update_memory_settings', get: 'get_memory_settings' },
  { key: 'ai_send_guard_settings', label: 'AI send guard', group: 'ai', kind: 'settings', update: 'update_ai_send_guard_settings', get: 'get_ai_send_guard_settings' },
  { key: 'ai_tuneup_settings', label: 'AI tune-up settings', group: 'ai', kind: 'settings', update: 'update_ai_tuneup_settings', get: 'get_ai_tuneup_settings' },
  // Sales
  { key: 'lead_stage', label: 'Lead stages', group: 'sales', kind: 'item', create: 'create_lead_stage', update: 'update_lead_stage', list: 'list_lead_stages' },
  { key: 'lead_fields', label: 'Lead fields', group: 'sales', kind: 'settings', update: 'update_lead_fields', get: 'get_lead_fields' },
  { key: 'lead_form_settings', label: 'Lead form settings', group: 'sales', kind: 'settings', update: 'update_lead_form_settings', get: 'get_lead_form_settings' },
  { key: 'followup_rule', label: 'Follow-up rules', group: 'sales', kind: 'item', create: 'create_followup_rule', update: 'update_followup_rule', list: 'list_followup_rules' },
  { key: 'followup_campaign_settings', label: 'Follow-up campaign settings', group: 'sales', kind: 'settings', update: 'update_followup_campaign_settings', get: 'get_followup_campaign_settings' },
  { key: 'routing_rule', label: 'Lead routing rules', group: 'sales', kind: 'item', create: 'create_routing_rule', update: 'update_routing_rule', get: 'get_routing_rule', omit: ['assigneeIds', 'userIds', 'teamIds'] },
  { key: 'stage_progression_rule', label: 'Stage progression rules', group: 'sales', kind: 'item', create: 'create_stage_progression_rule', update: 'update_stage_progression_rule', list: 'list_stage_progression_rules' },
  { key: 'pricing_rule', label: 'Pricing rules', group: 'sales', kind: 'item', create: 'create_pricing_rule', update: 'update_pricing_rule', list: 'list_pricing_rules' },
  { key: 'escalation_rule', label: 'Escalation rules', group: 'sales', kind: 'item', create: 'create_escalation_rule', update: 'update_escalation_rule', list: 'list_escalation_rules' },
  { key: 'negotiation_authority', label: 'Negotiation authority', group: 'sales', kind: 'settings', update: 'update_negotiation_authority', get: 'get_negotiation_authority' },
  { key: 'battlecard', label: 'Battlecards', group: 'sales', kind: 'item', create: 'create_battlecard', update: 'update_battlecard', list: 'list_battlecards' },
  { key: 'buylead_settings', label: 'IndiaMART buy-lead settings', group: 'sales', kind: 'settings', update: 'update_buylead_settings', get: 'get_buylead_settings' },
  // Nurture
  { key: 'customer_type', label: 'Customer types', group: 'nurture', kind: 'item', create: 'create_customer_type', update: 'update_customer_type', list: 'list_customer_types' },
  { key: 'engagement_status', label: 'Engagement statuses', group: 'nurture', kind: 'item', create: 'create_engagement_status', update: 'update_engagement_status', list: 'list_engagement_statuses' },
  { key: 'nurture_intent', label: 'Nurture intents', group: 'nurture', kind: 'item', create: 'create_nurture_intent', update: 'update_nurture_intent', list: 'list_nurture_intents' },
  { key: 'nurture_playbook', label: 'Nurture playbooks', group: 'nurture', kind: 'item', create: 'create_nurture_playbook', update: 'update_nurture_playbook', list: 'list_nurture_playbooks' },
  { key: 'nurture_channel_settings', label: 'Nurture channel settings', group: 'nurture', kind: 'settings', update: 'update_nurture_channel_settings', get: 'get_nurture_channel_settings' },
  // Messaging
  { key: 'email_template', label: 'Email templates', group: 'messaging', kind: 'item', create: 'create_email_template', update: 'update_email_template', get: 'get_email_template' },
  { key: 'email_marketing_settings', label: 'Email marketing settings', group: 'messaging', kind: 'settings', update: 'update_email_marketing_settings', get: 'get_email_marketing_settings' },
  { key: 'whatsapp_send_safety', label: 'WhatsApp send safety', group: 'messaging', kind: 'settings', update: 'update_whatsapp_send_safety', get: 'get_whatsapp_send_safety' },
  // Catalog
  { key: 'product_field_settings', label: 'Product fields', group: 'catalog', kind: 'settings', update: 'update_product_field_settings', get: 'get_product_field_settings' },
  { key: 'product_discovery_settings', label: 'Product discovery', group: 'catalog', kind: 'settings', update: 'update_product_discovery_settings', get: 'get_product_discovery_settings' },
  { key: 'product_sharing_settings', label: 'Product sharing', group: 'catalog', kind: 'settings', update: 'update_product_sharing_settings', get: 'get_product_sharing_settings' },
  { key: 'product_media_settings', label: 'Product media settings', group: 'catalog', kind: 'settings', update: 'update_product_media_settings', get: 'get_product_media_settings' },
  { key: 'vendor_settings', label: 'Vendor settings', group: 'catalog', kind: 'settings', update: 'update_vendor_settings', get: 'get_vendor_settings' },
  // Operations
  { key: 'document_settings', label: 'Document settings', group: 'operations', kind: 'settings', update: 'update_document_settings', get: 'get_document_settings' },
  { key: 'document_template', label: 'Document templates', group: 'operations', kind: 'item', create: 'create_document_template', update: 'update_document_template', list: 'list_document_templates' },
  { key: 'ops_form', label: 'Ops forms', group: 'operations', kind: 'item', create: 'create_ops_form', update: 'update_ops_form', get: 'get_ops_form' },
  { key: 'custom_dashboard', label: 'Custom dashboards', group: 'operations', kind: 'item', create: 'create_custom_dashboard', update: 'update_custom_dashboard', get: 'get_custom_dashboard' },
  // Team
  { key: 'member_template', label: 'Member templates', group: 'team', kind: 'item', create: 'save_member_template', update: 'save_member_template', list: 'list_member_templates', idArg: 'templateId', omit: ['fromUserId', 'userIds'] },
];

/** Arguments that are never template content. */
const ALWAYS_OMIT = new Set(['confirm', 'organization', 'dryRun', 'apply']);

const toolByName = (name: string | undefined): McpToolDef | undefined =>
  name ? MCP_TOOLS.find((t) => t.name === name) : undefined;

function props(def: McpToolDef | undefined): Record<string, unknown> {
  const p = (def?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties;
  return p && typeof p === 'object' ? p : {};
}

function required(def: McpToolDef | undefined): string[] {
  const r = (def?.inputSchema as { required?: unknown } | undefined)?.required;
  return Array.isArray(r) ? r.map(String) : [];
}

/** The id argument of a by-id tool: the spec's, else the first required `…Id` argument. */
export function idArgOf(def: McpToolDef | undefined, override?: string): string | null {
  if (override) return override;
  return required(def).find((k) => /Id$/.test(k)) ?? null;
}

export type ResolvedTemplateArea = TemplateAreaSpec & {
  /** Template fields: create + update tool arguments, minus ids, omitted and control arguments. */
  fields: string[];
  updateIdArg: string | null;
  getIdArg: string | null;
  /** Tools whose schema has `confirm` (a Super Admin push is the confirmation). */
  confirmTools: string[];
};

export function resolveArea(spec: TemplateAreaSpec): ResolvedTemplateArea {
  const create = toolByName(spec.create);
  const update = toolByName(spec.update);
  const get = toolByName(spec.get);
  const updateIdArg = spec.kind === 'item' ? idArgOf(update, spec.idArg) : null;
  const getIdArg = spec.kind === 'item' && get ? idArgOf(get, spec.idArg) : null;
  const omit = new Set([...(spec.omit ?? []), ...ALWAYS_OMIT]);
  if (updateIdArg) omit.add(updateIdArg);
  const fields = [...new Set([...Object.keys(props(create)), ...Object.keys(props(update))])].filter(
    (k) => !omit.has(k),
  );
  const confirmTools = [create, update]
    .filter((d): d is McpToolDef => !!d && 'confirm' in props(d))
    .map((d) => d.name);
  return { ...spec, fields, updateIdArg, getIdArg, confirmTools };
}

let cache: Map<string, ResolvedTemplateArea> | null = null;

export function templateAreas(): ResolvedTemplateArea[] {
  if (!cache) cache = new Map(TEMPLATE_AREAS.map((a) => [a.key, resolveArea(a)]));
  return [...cache.values()];
}

export function templateArea(key: string): ResolvedTemplateArea | undefined {
  templateAreas();
  return cache!.get(key);
}

/** Every MCP tool a template area relies on (checked by the spec: all must exist). */
export function templateAreaTools(): string[] {
  return TEMPLATE_AREAS.flatMap((a) => [a.create, a.update, a.get, a.list].filter(Boolean) as string[]);
}
