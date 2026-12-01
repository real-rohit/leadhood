import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { AI_GENERATION_MCP_TOOLS } from '../products/product-media-settings.util.js';

const executorSrc = [
  'mcp-executor.service.ts',
  'mcp-forms-ai.executor.ts',
  'mcp-studio-agent.executor.ts',
  'mcp-collections.executor.ts',
  'mcp-video-studio-library.executor.ts',
  'mcp-guide-videos.executor.ts',
  'mcp-media-library.executor.ts',
  'mcp-trading-sourcing.executor.ts',
  'mcp-agent-refusals.executor.ts',
  'mcp-ai-eval.executor.ts',
  'mcp-discovery-repair.executor.ts',
  'mcp-catalog-knowledge.executor.ts',
  'mcp-search-feedback.executor.ts',
  'mcp-truth-card.executor.ts',
  'mcp-discovery-media.executor.ts',
  'mcp-discovery-v2.executor.ts',
  'mcp-discovery-eval.tools.ts',
  'mcp-episodes.executor.ts',
  'mcp-followups-v3.executor.ts',
  'mcp-video-studio-review.executor.ts',
  'mcp-video-studio-translate.executor.ts',
  'mcp-video-studio-background.tools.ts',
  'mcp-video-studio-auto-edit.tools.ts',
  'mcp-video-studio-trust.tools.ts',
  'mcp-coverage.executor.ts',
  'mcp-task-engine.executor.ts',
  'mcp-routing.executor.ts',
  'mcp-ad-ai.executor.ts',
  'mcp-assistant.executor.ts',
  'mcp-assistant-workday.executor.ts',
  'mcp-morning-em.executor.ts',
  'mcp-ai-employees.executor.ts',
  'mcp-app-usage.executor.ts',
  'mcp-dev-access.executor.ts',
  'mcp-dashboard-desks.executor.ts',
  'mcp-desktop-prefs.executor.ts',
  'mcp-onboarding-flow.executor.ts',
  'mcp-custom-widgets.executor.ts',
  'mcp-billing.executor.ts',
  'mcp-ai-credits.executor.ts',
  'mcp-tenants-usage.executor.ts',
  'mcp-platform.executor.ts',
  'mcp-platform-control.executor.ts',
  'mcp-colony.executor.ts',
  'mcp-connected-apps.executor.ts',
  'mcp-whatsapp-status.executor.ts',
  'mcp-core-gaps.executor.ts',
  'mcp-avatar-video.executor.ts',
  'mcp-linkedin-outreach.executor.ts',
  'mcp-prospecting.executor.ts',
  'mcp-heygen-videos.executor.ts',
  'mcp-heygen-plan.executor.ts',
  'mcp-video-studio.executor.ts',
  'mcp-social-posts.executor.ts',
  'mcp-social-ai.executor.ts',
  'mcp-social-growth.executor.ts',
  'mcp-meta-ads-manager.executor.ts',
  'mcp-social-suite.executor.ts',
  'mcp-social-accounts.executor.ts',
  'mcp-social-comments.executor.ts',
  'mcp-comment-assist.executor.ts',
  'mcp-ai-employee-events.executor.ts',
  'mcp-email.executor.ts',
  'mcp-email-marketing.executor.ts',
  'mcp-documents.executor.ts',
  'mcp-commerce.executor.ts',
  'mcp-vastu.executor.ts',
  'mcp-records.executor.ts',
  'mcp-pitch.executor.ts',
  'mcp-catalog-analytics.executor.ts',
  'mcp-blog.executor.ts',
  'mcp-app-domain.executor.ts',
  'mcp-site-forms.executor.ts',
  'mcp-vendor-suite.executor.ts',
  'mcp-buylead.executor.ts',
  'mcp-capture-health.executor.ts',
  'mcp-capture-sources.executor.ts',
  'mcp-onboarding.executor.ts',
  'mcp-playbooks.executor.ts',
  'mcp-onboarding-agent.executor.ts',
  'mcp-memory.executor.ts',
  'mcp-ledger.executor.ts',
  'mcp-sales.executor.ts',
  'mcp-data-quality.executor.ts',
  'mcp-sale-linking.executor.ts',
  'mcp-sales-value.executor.ts',
  'mcp-meta-signals.executor.ts',
  'mcp-creative-learning.executor.ts',
  'mcp-meta-engine.executor.ts',
  'mcp-site-pixel.executor.ts',
  'mcp-meta-audiences.executor.ts',
  'mcp-learning.executor.ts',
  'mcp-reflector.executor.ts',
  'mcp-move-chooser.executor.ts',
  'mcp-policy.executor.ts',
  'mcp-customer-file.executor.ts',
  'mcp-brain-v3.executor.ts',
  'mcp-call-reports.executor.ts',
  'mcp-browser.executor.ts',
  'mcp-browser-admin.executor.ts',
  'mcp-trading-close.executor.ts',
]
  .map((f) => readFileSync(join(process.cwd(), 'src/modules/mcp', f), 'utf8'))
  .join('\n');

describe('MCP_TOOLS catalog', () => {
  it('exposes import, media and provider-specific broadcast tools with appropriate scopes', () => {
    for (const [name, scope] of Object.entries({
      get_lead_import_options: 'leads.read',
      import_leads: 'leads.write',
      upload_product_media: 'products.write',
      get_product_upload_settings: 'products.read',
      list_broadcast_instances: 'broadcasts.read',
      list_doubletick_templates: 'settings.read',
      broadcast_template: 'broadcasts.write',
      list_marketing_materials: 'products.read',
      upload_marketing_material: 'products.write',
      update_marketing_material: 'products.write',
      delete_marketing_material: 'products.delete',
      send_marketing_material: 'inbox.write',
    })) {
      expect(MCP_TOOLS.find((t) => t.name === name)?.scope).toBe(scope);
    }
    const schema: any = MCP_TOOLS.find(
      (t) => t.name === 'create_broadcast',
    )?.inputSchema;
    expect(schema.required).toEqual(['name']);
    expect(schema.properties.broadcastType.enum).toContain(
      'doubletick_template',
    );
    expect(schema.properties).toHaveProperty('templateName');
    expect(schema.properties).toHaveProperty('templateHeader');
    expect(schema.properties).toHaveProperty('templatePlaceholders');
    expect(schema.properties.channels.items.properties.maxPerDay.maximum).toBe(
      50000,
    );
    expect(
      MCP_TOOLS.find((t) => t.name === 'create_product')?.inputSchema,
    ).toHaveProperty('properties.files');
  });

  it('exposes Lead Routing Rules and steers assignment requests to them', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const name of [
      'list_routing_rules',
      'preview_routing_rule',
      'create_routing_rule',
      'update_routing_rule',
      'reorder_routing_rules',
      'delete_routing_rule',
      'test_routing_rule',
      'get_routing_rule_hits',
    ]) {
      expect(names.has(name)).toBe(true);
    }
    const list = MCP_TOOLS.find((t) => t.name === 'list_routing_rules')!;
    expect(list.description).toMatch(/NEVER build scheduled tasks/);
  });

  it('has unique tool names', () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('dispatches every catalog tool in the executor', () => {
    const missing = MCP_TOOLS.filter(
      (t) =>
        !executorSrc.includes(`case '${t.name}':`) &&
        !executorSrc.includes(`name === '${t.name}'`) &&
        // The last tool of a small executor runs after its if-blocks, marked with this comment.
        !new RegExp(`// ${t.name}\\r?\\n`).test(executorSrc),
    ).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it('exposes Operations Forms create/edit/fill tools', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const name of [
      'list_ops_forms',
      'get_ops_form',
      'create_ops_form',
      'update_ops_form',
      'publish_ops_form',
      'submit_ops_form',
      'list_ops_form_submissions',
      'update_ops_form_submission',
      'get_ops_forms_flags',
      'list_ops_form_lookup_options',
      'upload_ops_media',
      'open_ops_form_fill_session',
      'get_ops_flow_flags',
      'update_ops_feature_flags',
      'list_ops_stock_items',
      'create_ops_stock_item',
      'update_ops_stock_item',
      'delete_ops_stock_item',
      'list_ops_stock_links',
      'link_ops_stock_field',
      'unlink_ops_stock_field',
      'get_ops_block_cost',
      'get_ops_stock_overview',
      'list_ops_low_stock',
      'get_ops_stock_ledger',
      'move_ops_stock',
      'get_ops_cost_report',
      'list_ops_cost_fields',
      'list_ops_stock_link_suggestions',
      'list_ops_cost_keys',
      'set_ops_cost_key',
      'remove_ops_cost_key',
      'get_ops_stock_rates',
      'list_ops_stock_locations',
      'save_ops_stock_location',
      'get_ops_stock_places',
      'transfer_ops_stock',
      'set_ops_stock_lots',
      'list_ops_reorder_suggestions',
      'list_ops_purchase_orders',
      'create_ops_purchase_order',
      'update_ops_purchase_order',
      'approve_ops_purchase_order',
      'cancel_ops_purchase_order',
      'receive_ops_purchase_order',
      'get_item_progress',
      'list_formula_presets',
      'save_formula_presets',
      'get_ops_costing_status',
      'list_ops_cost_heads',
      'save_ops_cost_head',
      'delete_ops_cost_rate',
      'delete_ops_cost_head',
      'set_ops_form_item_reference',
      'list_ops_cost_mappings',
      'map_ops_cost_field',
      'unmap_ops_cost_field',
      'get_ops_slip_costs',
      'rebook_ops_costs',
    ]) {
      expect(names.has(name)).toBe(true);
    }
    expect(names.has('create_ops_flow')).toBe(false);
    expect(names.has('list_ops_records')).toBe(false);
  });

  it('registers WhatsApp group tools as first-class catalog entries', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const name of [
      'list_whatsapp_groups',
      'get_whatsapp_group',
      'get_whatsapp_group_messages',
      'get_whatsapp_group_message_image',
      'sync_whatsapp_groups',
    ]) {
      expect(names.has(name)).toBe(true);
    }
  });

  it('exposes the factory Task Engine with operations scopes and honest hints', () => {
    const byName = new Map(MCP_TOOLS.map((t) => [t.name, t]));
    const reads = [
      'get_task_engine_setup',
      'get_production_board',
      'search_blocks',
      'get_block_journey',
      'list_factory_tasks',
      'go_live_report',
      'get_factory_task',
      'list_work_groups',
      'list_held_tasks',
      'get_chain_health',
      'list_chain_changes',
      'get_group_overview',
      'get_resolved_settings',
      'get_missing_info',
      'get_work_history',
      'get_slip_print',
      'list_slip_edits',
      'get_copy_people',
      'list_setup_changes',
      'list_entry_points',
      'list_action_buttons',
      'preview_action_button',
      'list_pick_up_blocks',
      'get_block_step_forms',
      'get_slip_changes',
    ];
    const writes = [
      'create_chain',
      'delete_chain',
      'save_work_group',
      'delete_work_group',
      'set_chain_active',
      'update_process_step',
      'add_process_step',
      'update_task_engine_settings',
      'go_live_apply',
      'set_missing_info_rule',
      'create_missing_info_tasks',
      'skip_factory_task',
      'block_factory_task',
      'hold_factory_task',
      'release_held_task',
      'resolve_help_slip',
      'update_chain',
      'set_entry_points',
      'save_action_button',
      'delete_action_button',
      'reorder_action_buttons',
      'press_action_button',
      'reorder_process_steps',
      'delete_process_step',
      'move_orphan_tasks',
      'fix_chain_health',
      'undo_chain_change',
      'decide_next_step',
      'plan_items',
      'plan_open_tasks',
      'save_team',
      'save_team_role',
      'delete_team',
      'save_plan_entry',
      'delete_plan_entry',
      'replan_task',
      'unplan_task',
      'claim_factory_task',
      'take_open_into_planning',
      'move_block_to_step',
      'request_block_split',
      'pick_up_block',
      'fill_block_step',
      'edit_block_step_slip',
      'bulk_group_action',
      'move_chains',
      'copy_chain',
      'copy_group',
      'set_task_kitting',
      'reassign_factory_task',
    ];
    for (const name of reads) {
      expect(byName.get(name)?.scope).toBe('operations.read');
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(true);
    }
    for (const name of writes) {
      expect(byName.get(name)?.scope).toBe('operations.write');
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(false);
    }
    expect(
      (byName.get('go_live_apply')?.inputSchema as any).required,
    ).toContain('confirm');
  });

  it('does not put title on tool annotations (ChatGPT drops those tools)', () => {
    const titled = MCP_TOOLS.filter(
      (t) => t.annotations && 'title' in t.annotations,
    ).map((t) => t.name);
    expect(titled).toEqual([]);
  });
});

describe('AI photo generation tools', () => {
  it('every tool hidden by the org switch exists and needs an owner/admin permission', () => {
    const names = new Set(MCP_TOOLS.map((t: { name: string }) => t.name));
    for (const name of AI_GENERATION_MCP_TOOLS)
      expect(names.has(name)).toBe(true);
    expect(names.has('generate_missing_product_media')).toBe(false);
  });
});
