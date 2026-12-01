import { BadRequestException } from '@nestjs/common';
import { OrgModulesService } from './org-modules.service.js';
import {
  ORG_MODULES,
  envAllows,
  moduleState,
  orgModule,
} from './org-modules.registry.js';
import * as reg from './org-modules.registry.js';
import { MCP_TOOLS } from '../mcp/mcp-tools.catalog.js';
import * as flows from '../operations/ops-flows-flags.js';
import * as forms from '../operations/forms/ops-forms-flags.js';
import { VASTU_MODULE_ENV, VASTU_MODULE_ORG } from '../vastu/vastu-flags.js';
import { PITCH_MODULE_ENV, PITCH_MODULE_ORG } from '../pitches/pitch-flags.js';

function makeService(settings: Record<string, unknown>) {
  const service = Object.create(
    OrgModulesService.prototype,
  ) as OrgModulesService;
  const saved: any[] = [];
  const chain: any = {
    from: () => chain,
    where: () => chain,
    limit: jest.fn().mockResolvedValue([{ settings }]),
  };
  (service as any).db = {
    db: {
      select: () => chain,
      update: () => ({
        set: (v: any) => {
          saved.push(v);
          return { where: jest.fn().mockResolvedValue(undefined) };
        },
      }),
    },
  };
  return { service, saved };
}

describe('org modules registry', () => {
  it('uses the same keys and env names as the module flags', () => {
    const pairs: [string, string][] = [
      [VASTU_MODULE_ORG, VASTU_MODULE_ENV],
      [PITCH_MODULE_ORG, PITCH_MODULE_ENV],
      [forms.OPS_COSTING_ORG, forms.OPS_COSTING_ENV],
      [forms.OPS_FORMS_FLOW_TRIGGER_ORG, forms.OPS_FORMS_FLOW_TRIGGER_ENV],
      [
        forms.OPS_FORMS_CREATABLE_SELECT_ORG,
        forms.OPS_FORMS_CREATABLE_SELECT_ENV,
      ],
      [
        forms.OPS_FORMS_LOOKUP_ANSWER_PULL_ORG,
        forms.OPS_FORMS_LOOKUP_ANSWER_PULL_ENV,
      ],
      [forms.OPS_FORMS_GROUP_INHERIT_ORG, forms.OPS_FORMS_GROUP_INHERIT_ENV],
      [
        flows.OPS_FLOWS_CONTEXT_PREFILL_ORG,
        flows.OPS_FLOWS_CONTEXT_PREFILL_ENV,
      ],
      [
        flows.OPS_FLOWS_LOOPBACK_ROUTING_ORG,
        flows.OPS_FLOWS_LOOPBACK_ROUTING_ENV,
      ],
      [
        flows.OPS_FLOWS_RECURSIVE_FANOUT_ORG,
        flows.OPS_FLOWS_RECURSIVE_FANOUT_ENV,
      ],
      [
        flows.OPS_FLOWS_REMAINING_QUANTITY_ORG,
        flows.OPS_FLOWS_REMAINING_QUANTITY_ENV,
      ],
      [flows.OPS_FLOWS_SELECT_OTHER_ORG, flows.OPS_FLOWS_SELECT_OTHER_ENV],
      [flows.OPS_FLOWS_FORMULA_FIELDS_ORG, flows.OPS_FLOWS_FORMULA_FIELDS_ENV],
      [
        flows.OPS_FLOWS_TRISTATE_BOOLEAN_ORG,
        flows.OPS_FLOWS_TRISTATE_BOOLEAN_ENV,
      ],
      [
        flows.OPS_FLOWS_CROSS_STAGE_SHOWIF_ORG,
        flows.OPS_FLOWS_CROSS_STAGE_SHOWIF_ENV,
      ],
      [
        flows.OPS_FLOWS_DATETIME_FIELDS_ORG,
        flows.OPS_FLOWS_DATETIME_FIELDS_ENV,
      ],
    ];
    for (const [key, env] of pairs) expect(orgModule(key)?.env).toBe(env);
    expect(new Set(ORG_MODULES.map((m) => m.key)).size).toBe(
      ORG_MODULES.length,
    );
  });

  it('works out the effective state: setting, default and the server kill-switch', () => {
    const vastu = orgModule('vastu')!,
      lookup = orgModule('opsFormsLookup')!;
    expect(moduleState(vastu, {}, {}).enabled).toBe(false);
    expect(moduleState(vastu, { vastu: true }, {}).enabled).toBe(true);
    expect(
      moduleState(vastu, { vastu: true }, { VASTU_MODULE: 'false' }),
    ).toMatchObject({ enabled: false, allowed: false, set: true });
    expect(moduleState(lookup, {}, {}).enabled).toBe(true);
    expect(moduleState(lookup, { opsFormsLookup: false }, {}).enabled).toBe(
      false,
    );
    expect(envAllows(null, {})).toBe(true);
  });
});

describe('OrgModulesService', () => {
  it('turns modules on, off and back to default, keeping other settings', async () => {
    const { service, saved } = makeService({
      timezone: 'Asia/Kolkata',
      enabledModules: { vastu: false, opsFormsWidgets: false, custom: 1 },
    });
    const out = await service.update('org', {
      vastu: true,
      opsFormsWidgets: null,
    });
    const next = saved[0].settings;
    expect(next.timezone).toBe('Asia/Kolkata');
    expect(next.enabledModules).toEqual({ vastu: true, custom: 1 });
    expect(out.modules.find((m) => m.key === 'opsFormsWidgets')).toMatchObject({
      set: null,
      enabled: true,
    });
  });

  it('refuses unknown keys and non-boolean values', async () => {
    const { service } = makeService({});
    await expect(
      service.update('org', { superPowers: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('org', { vastu: 'yes' as unknown as boolean }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('records the day operations costing was first turned on', async () => {
    const { service, saved } = makeService({
      timezone: 'Asia/Kolkata',
      enabledModules: {},
    });
    await service.update('org', { opsCosting: true });
    expect(saved[0].settings.opsCosting?.startedOn).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
  });
});

describe('workspace type and areas', () => {
  const colony = { workspaceType: 'colony' };

  it('a business org with default switches has only the Leadhood off-story areas off', () => {
    expect(reg.offAreas({}).map((m) => m.key)).toEqual(['whatsappGroups', 'trading', 'mobileApp']);
    expect(reg.offNavSections({})).toEqual(['whatsapp-groups', 'colony']);
    expect(reg.navWithOrgModules({}, null, ['leads', 'inbox'])).toEqual(['leads', 'inbox']);
    const on = { enabledModules: { whatsappGroups: true, trading: true, mobileApp: true } };
    expect(reg.offAreas(on)).toEqual([]);
    expect(reg.navWithOrgModules(on, null, ['leads', 'inbox'])).toBeNull();
    expect(reg.isModuleOn({}, 'leads')).toBe(true);
    expect(reg.isModuleOn({}, 'colony')).toBe(false);
  });

  it('turns the sales areas off and Colony on for a colony org, settings still win', () => {
    expect(reg.isModuleOn(colony, 'leads')).toBe(false);
    expect(reg.isModuleOn(colony, 'salesAi')).toBe(false);
    expect(reg.isModuleOn(colony, 'colony')).toBe(true);
    expect(
      reg.isModuleOn(
        { ...colony, enabledModules: { vendorsSourcing: true } },
        'vendorsSourcing',
      ),
    ).toBe(true);
    const nav = reg.navWithOrgModules(colony, null, [
      'inbox',
      'tasks',
      'leads',
      'operations',
      'custom-dashboards',
      'settings',
      'products',
    ]);
    expect(nav).toEqual([
      'inbox',
      'tasks',
      'operations',
      'custom-dashboards',
      'settings',
    ]);
  });

  it('maps API paths of off areas only', () => {
    const areas = reg.offAreas(colony);
    expect(reg.moduleForApiPath('/api/leads/123', areas)?.key).toBe('leads');
    expect(
      reg.moduleForApiPath('/api/organizations/abc/meta-ads/report', areas)
        ?.key,
    ).toBe('metaAds');
    expect(reg.moduleForApiPath('/api/leadsfoo', areas)).toBeNull();
    expect(reg.moduleForApiPath('/api/task-engine/records', areas)).toBeNull();
    expect(reg.moduleForApiPath('/api/customers', areas)).toBeNull();
    expect(reg.moduleForApiPath('/api/leads', reg.offAreas({}))).toBeNull();
  });

  it('keeps shared MCP tools and removes sales ones in a colony org', () => {
    const off = new Set(reg.offAreas(colony).map((m) => m.key));
    const hidden = (n: string) => {
      const m = reg.moduleForMcpTool(n);
      return Boolean(m && off.has(m.key));
    };
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const n of [
      'create_lead',
      'create_broadcast',
      'create_product',
      'list_followups',
      'get_meta_ads_dashboard',
      'list_vendors',
      'create_proforma',
      'social_create_post',
      'list_indiamart_leads',
      'get_production_board',
    ]) {
      expect(names.has(n)).toBe(true);
      expect(hidden(n)).toBe(true);
    }
    for (const n of [
      'create_chain',
      'list_tasks',
      'create_task',
      'list_ops_forms',
      'submit_ops_form',
      'list_whatsapp_groups',
      'send_message',
      'search_customers',
      'update_customer',
      'list_members',
      'invite_team_member',
      'list_pending_approvals',
      'create_custom_dashboard',
      'list_notifications',
      'get_org_settings',
      'list_whatsapp_instances',
      'get_chain_records',
      'list_task_categories',
      'get_task_engine_setup',
      'reorder_process_steps',
      'create_document_template',
      'get_org_modules',
      'create_organization',
    ]) {
      expect(names.has(n)).toBe(true);
      expect(hidden(n)).toBe(false);
    }
  });
});

describe('colony module gating', () => {
  it('hides colony tools and the colony API in business orgs only', () => {
    const offBusiness = new Set(reg.offGated({}).map((m) => m.key));
    const offColony = new Set(reg.offGated({ workspaceType: 'colony' }).map((m) => m.key));
    for (const n of ['import_colony_sheet', 'set_bill_heads', 'set_complaint_handlers', 'get_colony_settings']) {
      expect(reg.moduleForMcpTool(n)?.key).toBe('colony');
    }
    expect(offBusiness.has('colony')).toBe(true);
    expect(offColony.has('colony')).toBe(false);
    expect(reg.moduleForApiPath('/api/colony/units', reg.offGated({}))?.key).toBe('colony');
    expect(reg.moduleForApiPath('/api/colony/units', reg.offGated({ workspaceType: 'colony' }))).toBeNull();
  });

  it('keeps null nav for business orgs and builds a role list for colony orgs', () => {
    const all = ['inbox', 'leads', 'packing-lists', 'web-capture', 'tasks', 'colony'];
    const allOn = { enabledModules: { whatsappGroups: true, trading: true, mobileApp: true } };
    expect(reg.navWithOrgModules(allOn, null, all, 'agent')).toBeNull();
    expect(reg.navWithOrgModules({ workspaceType: 'colony' }, null, all, 'agent')).toEqual(['inbox', 'tasks', 'colony']);
    // packing-lists is an area of its own, so it is off for the owner too.
    expect(reg.navWithOrgModules({ workspaceType: 'colony' }, null, all, 'owner')).toEqual(['inbox', 'tasks', 'colony']);
    expect(reg.navWithOrgModules({ workspaceType: 'colony', enabledModules: { packingLists: true } }, null, all, 'agent')).toEqual(['inbox', 'tasks', 'colony']);
    expect(reg.navWithOrgModules({ workspaceType: 'colony', enabledModules: { packingLists: true } }, null, all, 'owner')).toEqual(['inbox', 'packing-lists', 'tasks', 'colony']);
  });
});
