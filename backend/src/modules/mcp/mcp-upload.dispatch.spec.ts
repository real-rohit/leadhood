import 'reflect-metadata';
import { McpCoverageExecutor } from './mcp-coverage.executor.js';
import { McpExecutorService } from './mcp-executor.service.js';
const actor = {
  organizationId: 'org',
  userId: 'user',
  role: 'owner',
  scopes: ['*'],
  apiKeyId: 'key',
};
const instance = '11111111-1111-4111-8111-111111111111';
describe('MCP import and broadcast dispatch', () => {
  it('delegates a bulk import with the authenticated actor scope and preserves dry-run', async () => {
    const executor = Object.create(
      McpCoverageExecutor.prototype,
    ) as McpCoverageExecutor;
    const importLeads = jest
      .fn()
      .mockResolvedValue({ dryRun: true, summary: { total: 1 } });
    (executor as any).leads = { importLeads };
    await executor.dispatch(actor, 'import_leads', {
      rows: [{ name: 'Dealer', phone: '919000000000' }],
      dryRun: true,
    });
    expect(importLeads).toHaveBeenCalledWith(
      'org',
      'user',
      expect.objectContaining({
        dryRun: true,
        rows: [{ name: 'Dealer', phone: '919000000000' }],
      }),
      { userId: 'user', role: 'owner' },
    );
    await expect(
      executor.dispatch(actor, 'import_leads', { rows: [] }),
    ).rejects.toThrow();
    expect(importLeads).toHaveBeenCalledTimes(1);
  });
  it('preserves mixed industry fields and prevents oversized custom data reaching the importer', async () => {
    const executor = Object.create(
      McpCoverageExecutor.prototype,
    ) as McpCoverageExecutor;
    const importLeads = jest.fn().mockResolvedValue({});
    (executor as any).leads = { importLeads };
    const rows = [
      {
        phone: '+919876543210',
        leadType: 'Architect',
        product: 'Marble',
        extraFields: { GST: '08ABCDE1234F1Z5', Budget: '₹5 lakh' },
      },
      {
        phone: '+447911123456',
        segment: 'SaaS prospect',
        businessType: 'Software',
        extraFields: { Seats: '25', Requirements: '{"integrations":["ERP"]}' },
      },
    ];
    await executor.dispatch(actor, 'import_leads', { rows, dryRun: true });
    expect(importLeads).toHaveBeenCalledWith(
      'org',
      'user',
      expect.objectContaining({ rows }),
      expect.anything(),
    );
    await expect(
      executor.dispatch(actor, 'import_leads', {
        rows: [
          { phone: '919000000000', extraFields: { Notes: 'x'.repeat(2001) } },
        ],
      }),
    ).rejects.toThrow('2000');
    await expect(
      executor.dispatch(actor, 'import_leads', {
        rows,
        defaultCountryCode: '+91',
      }),
    ).rejects.toThrow('digits');
    expect(importLeads).toHaveBeenCalledTimes(1);
  });
  it('preserves audience and per-number settings and supports the old single-number input', async () => {
    const executor = Object.create(McpExecutorService.prototype) as any;
    const create = jest.fn().mockResolvedValue({ id: 'draft' });
    executor.broadcasts = { create };
    const input = {
      name: 'Stock',
      messageBody: 'Available',
      leadQuery: { tag: 'dealer' },
      channels: [
        {
          whatsappInstanceId: instance,
          maxPerDay: 300,
          gapMinSeconds: 20,
          gapMaxSeconds: 40,
        },
      ],
      productIds: [instance],
      strictTimezone: 'Asia/Kolkata',
    };
    await executor.dispatch(actor, 'create_broadcast', input);
    expect(create).toHaveBeenLastCalledWith(
      'org',
      'user',
      expect.objectContaining(input),
    );
    await executor.dispatch(actor, 'create_broadcast', {
      name: 'Old client',
      messageBody: 'Stock',
      whatsappInstanceId: instance,
    });
    expect(create).toHaveBeenLastCalledWith(
      'org',
      'user',
      expect.objectContaining({ channels: [{ whatsappInstanceId: instance }] }),
    );
    await expect(
      executor.dispatch({ ...actor, role: 'agent' }, 'create_broadcast', input),
    ).rejects.toThrow('Agents cannot');
    expect(create).toHaveBeenCalledTimes(2);
  });
  it('creates and starts a DoubleTick draft with customer-local working hours', async () => {
    const executor = Object.create(McpExecutorService.prototype) as any;
    const create = jest.fn().mockResolvedValue({ id: 'draft' });
    const start = jest.fn().mockResolvedValue({ status: 'running' });
    executor.broadcasts = { create, start };
    const input = {
      name: 'Daytime offers', broadcastType: 'doubletick_template',
      templateName: 'offer', templateLanguage: 'en', templatePlaceholders: ['{name}'],
      timezoneMode: 'customer_phone', strictTimezone: 'Asia/Kolkata',
      channels: [{ whatsappInstanceId: instance, startTime: '09:00', endTime: '19:00' }],
    };
    await executor.dispatch(actor, 'create_broadcast', input);
    expect(create).toHaveBeenCalledWith('org', 'user', expect.objectContaining(input));
    await executor.dispatch(actor, 'start_broadcast', { broadcastId: 'draft' });
    expect(start).toHaveBeenCalledWith('org', 'draft');
  });
  it('discovers configured import choices with organization and team scope', async () => {
    const executor = Object.create(McpExecutorService.prototype) as any;
    executor.stages = {
      findAll: jest
        .fn()
        .mockResolvedValue([{ id: instance, name: 'Qualified', kind: 'open' }]),
    };
    executor.nurtureVocab = {
      findAllSegments: jest
        .fn()
        .mockResolvedValue([
          { id: instance, label: 'Existing dealer', isActive: true },
        ]),
    };
    executor.team = {
      listUsers: jest
        .fn()
        .mockResolvedValue([{ id: instance, name: 'Sales agent' }]),
    };
    executor.leads = {
      listTags: jest.fn().mockResolvedValue(['trade-fair']),
      getImportOrchestrationOptions: jest
        .fn()
        .mockResolvedValue({
          stageFields: [],
          fieldsBySegment: [],
          factsStore: 'lead_states.facts',
        }),
    };
    const options = await executor.dispatch(
      actor,
      'get_lead_import_options',
      {},
    );
    expect(options.segments).toEqual([
      { id: instance, label: 'Existing dealer', isActive: true },
    ]);
    expect(options.stages[0].name).toBe('Qualified');
    expect(options.priorities).toEqual(['low', 'medium', 'high', 'urgent']);
    expect(options.unsupportedNativeImportFields).toContain('tags');
    expect(executor.team.listUsers).toHaveBeenCalledWith('org', {
      userId: 'user',
      role: 'owner',
    });
    expect(executor.nurtureVocab.findAllSegments).toHaveBeenCalledWith('org');
    executor.team.listUsers.mockClear();
    executor.nurtureVocab.findAllSegments.mockClear();
    const limited = await executor.dispatch(
      { ...actor, scopes: ['leads.read'] },
      'get_lead_import_options',
      {},
    );
    expect(
      executor.leads.getImportOrchestrationOptions,
    ).toHaveBeenLastCalledWith('org', undefined, false, false);
    expect(limited.segments).toBeNull();
    expect(limited.assignees).toBeNull();
    expect(limited.permissionsRequired).toEqual(['nurture.read', 'team.read']);
    expect(executor.team.listUsers).not.toHaveBeenCalled();
    expect(executor.nurtureVocab.findAllSegments).not.toHaveBeenCalled();
  });
  it('keeps bulk rows and media bytes out of MCP audit records', () => {
    const executor = Object.create(McpExecutorService.prototype) as any;
    expect(
      executor.safeArgs({
        rows: [{ phone: 'private' }],
        files: [{ fileData: 'private' }],
        fileData: 'private',
        productId: 'product',
      }),
    ).toEqual({ rowCount: 1, fileCount: 1, productId: 'product' });
  });

  it('routes marketing library tools to the same service as the app, with app permissions', async () => {
    const executor = Object.create(
      McpCoverageExecutor.prototype,
    ) as McpCoverageExecutor;
    const marketing = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'm1' }),
      update: jest.fn().mockResolvedValue({ id: 'm1' }),
      remove: jest.fn().mockResolvedValue({ success: true }),
    };
    (executor as any).marketing = marketing;
    await executor.dispatch(actor, 'upload_marketing_material', {
      name: 'Showroom',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      fileData: 'AAAA',
      bogus: 'dropped',
    });
    expect(marketing.create).toHaveBeenCalledWith('org', 'user', {
      name: 'Showroom',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      fileData: 'AAAA',
    });
    await executor.dispatch(actor, 'update_marketing_material', { materialId: 'm1', isActive: false });
    expect(marketing.update).toHaveBeenCalledWith('org', 'm1', { isActive: false });
    await expect(
      executor.dispatch(actor, 'delete_marketing_material', { materialId: 'm1' }),
    ).rejects.toThrow();
    expect(marketing.remove).not.toHaveBeenCalled();
    await executor.dispatch(actor, 'delete_marketing_material', { materialId: 'm1', confirm: true });
    expect(marketing.remove).toHaveBeenCalledWith('org', 'm1');

    (marketing as any).sendToConversation = jest.fn().mockResolvedValue({ id: 'msg' });
    const agent = { ...actor, role: 'agent' };
    await executor.dispatch(agent, 'send_marketing_material', { materialId: 'm1', conversationId: 'c1', message: 'Hi' });
    expect((marketing as any).sendToConversation).toHaveBeenCalledWith(
      'org',
      { userId: 'user', role: 'agent' },
      'm1',
      { conversationId: 'c1', message: 'Hi' },
      { client: 'unknown' },
    );
    await executor.dispatch(agent, 'list_marketing_materials', {});
    expect(marketing.list).toHaveBeenCalledWith('org');
    await expect(
      executor.dispatch(agent, 'upload_marketing_material', { name: 'x', fileName: 'a.jpg', mimeType: 'image/jpeg', fileData: 'AAAA' }),
    ).rejects.toThrow('cannot do this in Leadhood either');
  });

  it('lets a manager or agent upload marketing only when the owner granted it', async () => {
    const executor = Object.create(
      McpCoverageExecutor.prototype,
    ) as McpCoverageExecutor;
    const marketing = { create: jest.fn().mockResolvedValue({ id: 'm1' }) };
    (executor as any).marketing = marketing;
    const upload = { name: 'x', fileName: 'a.jpg', mimeType: 'image/jpeg', fileData: 'AAAA' };
    const manager = { ...actor, role: 'manager' };
    await expect(
      executor.dispatch(manager, 'upload_marketing_material', upload),
    ).rejects.toThrow('cannot do this in Leadhood either');

    // A products grant alone does not open the marketing library.
    await expect(
      executor.dispatch(
        { ...manager, grantedPermissions: ['manage_products'] },
        'upload_marketing_material',
        upload,
      ),
    ).rejects.toThrow('cannot do this in Leadhood either');

    await executor.dispatch(
      { ...actor, role: 'agent', grantedPermissions: ['manage_marketing'] },
      'upload_marketing_material',
      upload,
    );
    expect(marketing.create).toHaveBeenCalledTimes(1);

    // Admins keep it through their role, with no grant.
    await executor.dispatch({ ...actor, role: 'admin' }, 'upload_marketing_material', upload);
    expect(marketing.create).toHaveBeenCalledTimes(2);
  });
});
