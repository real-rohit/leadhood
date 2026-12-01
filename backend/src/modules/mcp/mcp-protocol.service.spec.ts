import { McpProtocolService } from './mcp-protocol.service.js';
import type { McpActor } from './mcp-tool.util.js';

const actor: McpActor = {
  organizationId: 'org',
  userId: 'user',
  role: 'owner',
  scopes: ['*'],
  apiKeyId: 'key',
};

describe('McpProtocolService tools/list', () => {
  const protocol = new McpProtocolService({} as any, {} as any);

  it('exposes WhatsApp group tools next to other WhatsApp tools without outputSchema', () => {
    const tools = protocol.toolsForActor(actor);
    const names = tools.map((t) => t.name);
    const instanceAt = names.indexOf('list_whatsapp_instances');
    expect(names.slice(instanceAt, instanceAt + 8)).toEqual([
      'list_whatsapp_instances',
      'list_whatsapp_groups',
      'get_whatsapp_group',
      'get_whatsapp_group_messages',
      'get_whatsapp_groups_digest',
      'get_whatsapp_group_message_image',
      'sync_whatsapp_groups',
      'set_whatsapp_ai_mode',
    ]);
    expect(tools.every((t) => !('outputSchema' in t))).toBe(true);
    const groups = tools.find((t) => t.name === 'list_whatsapp_groups');
    const instances = tools.find((t) => t.name === 'list_whatsapp_instances');
    expect(groups?.inputSchema).toEqual(instances?.inputSchema);
    expect(groups?.annotations).toEqual(instances?.annotations);
    for (const name of [
      'list_whatsapp_groups',
      'get_whatsapp_group',
      'get_whatsapp_group_messages',
      'sync_whatsapp_groups',
    ]) {
      expect(names).toContain(name);
    }
    for (const tool of tools) {
      const ann = (tool as { annotations?: Record<string, unknown> })
        .annotations;
      if (!ann) continue;
      expect(ann).not.toHaveProperty('title');
      expect(Object.keys(ann).sort()).toEqual(
        Object.keys(ann)
          .filter((k) =>
            [
              'readOnlyHint',
              'destructiveHint',
              'openWorldHint',
              'idempotentHint',
            ].includes(k),
          )
          .sort(),
      );
    }
  });

  it('gives ChatGPT the same full catalog as other clients', () => {
    const chatgpt = protocol.toolsForActor({ ...actor, clientType: 'chatgpt' });
    const full = protocol.toolsForActor(actor);
    const names = chatgpt.map((t) => t.name);
    expect(chatgpt).toHaveLength(full.length);
    expect(names).toEqual(full.map((t) => t.name));
    expect(names.indexOf('list_whatsapp_groups')).toBe(
      names.indexOf('list_whatsapp_instances') + 1,
    );
    for (const name of [
      'search_leads',
      'send_message',
      'list_whatsapp_instances',
      'list_whatsapp_groups',
      'get_whatsapp_group',
      'get_whatsapp_group_messages',
      'sync_whatsapp_groups',
      'set_whatsapp_ai_mode',
      'submit_ops_form',
      'bulk_reassign_leads',
    ]) {
      expect(names).toContain(name);
    }
  });
});

describe('McpProtocolService with several organizations', () => {
  const orgs = [
    {
      id: 'org',
      name: 'Stone Expert',
      slug: 'stone',
      role: 'owner',
      permissions: [],
      isDefault: true,
    },
    {
      id: 'org-2',
      name: 'Leadhood',
      slug: 'ventaiq',
      role: 'admin',
      permissions: [],
      isDefault: false,
    },
  ];
  const executor = {
    visibleTools: jest.fn(async () => [
      {
        name: 'search_leads',
        description: 'Search',
        inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      },
    ]),
    call: jest.fn(async (a: McpActor) => ({
      content: [{ type: 'text', text: a.organizationId }],
    })),
  };
  const auth = {
    accessibleOrganizations: jest.fn(async () => orgs),
    actorForOrganization: jest.fn(async (a: McpActor, ref: unknown) =>
      ref ? { ...a, organizationId: 'org-2', role: 'admin' } : a,
    ),
  };
  const protocol = new McpProtocolService(executor as any, auth as any);

  it('adds list_organizations and an organization argument to every tool', async () => {
    const { payload } = await protocol.handle(
      { id: 1, method: 'tools/list' },
      actor,
    );
    const tools = (payload as any).result.tools;
    expect(tools[0].name).toBe('list_organizations');
    const search = tools.find((t: any) => t.name === 'search_leads');
    expect(Object.keys(search.inputSchema.properties)).toEqual([
      'q',
      'organization',
    ]);
    expect(search.inputSchema.properties.organization.description).toContain(
      'Leadhood',
    );
  });

  it('lists tools that are on in any of the organizations (e.g. pitches only in Leadhood)', async () => {
    await protocol.handle({ id: 4, method: 'tools/list' }, actor);
    const [, orgIds] = executor.visibleTools.mock.calls.at(-1) as any[];
    expect(orgIds).toEqual(['org', 'org-2']);
  });

  it('runs a tool in the organization named in the call', async () => {
    await protocol.handle(
      {
        id: 2,
        method: 'tools/call',
        params: {
          name: 'search_leads',
          arguments: { q: 'x', organization: 'Leadhood' },
        },
      },
      actor,
    );
    const [calledActor, , args] = executor.call.mock.calls.at(-1) as any[];
    expect(calledActor.organizationId).toBe('org-2');
    expect(args).toEqual({ q: 'x' });
  });

  it('keeps a single-org connection unchanged', async () => {
    auth.accessibleOrganizations.mockResolvedValueOnce([orgs[0]]);
    const { payload } = await protocol.handle(
      { id: 3, method: 'tools/list' },
      actor,
    );
    const tools = (payload as any).result.tools;
    expect(tools.map((t: any) => t.name)).toEqual(['search_leads']);
  });
});
