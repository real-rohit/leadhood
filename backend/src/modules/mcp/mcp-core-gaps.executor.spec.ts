import { ForbiddenException } from '@nestjs/common';
import { McpCoreGapsExecutor } from './mcp-core-gaps.executor.js';
import { MCP_CORE_GAPS_TOOLS } from './mcp-core-gaps.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const actor = (role: string, grantedPermissions: string[] = []): McpActor => ({
  organizationId: 'org-1',
  userId: 'user-1',
  role,
  grantedPermissions,
  scopes: ['*'],
  apiKeyId: 'key-1',
});

function build() {
  const whatsapp = {
    deleteInstance: jest.fn().mockResolvedValue({ ok: true }),
    getInstanceDependencies: jest.fn().mockResolvedValue({ chats: 0 }),
  };
  const instagram = {
    createOrUpdateInstance: jest.fn().mockResolvedValue({
      id: 'ig-1',
      appSecret: 'super-secret-value',
      pageAccessToken: 'token-value-1234',
      verifyToken: 'verify-abc',
    }),
    generateVerifyToken: jest
      .fn()
      .mockResolvedValue([
        { id: 'ig-1', verifyToken: 'new-verify', appSecret: 'x' },
      ]),
  };
  const metaAds = { update: jest.fn().mockResolvedValue({}) };
  const metaCatalog = { syncNow: jest.fn().mockResolvedValue({ ok: true }) };
  const commandCenter = { getSnapshot: jest.fn().mockResolvedValue({}) };
  const services: Record<string, unknown> = {
    whatsapp,
    instagram,
    metaAds,
    metaCatalog,
    commandCenter,
  };
  const ex = Object.create(
    McpCoreGapsExecutor.prototype,
  ) as McpCoreGapsExecutor;
  Object.assign(ex, services);
  return { ex, whatsapp, instagram, metaAds, metaCatalog, commandCenter };
}

describe('McpCoreGapsExecutor', () => {
  it('handles every tool of its catalog', () => {
    const { ex } = build();
    for (const t of MCP_CORE_GAPS_TOOLS) expect(ex.handles(t.name)).toBe(true);
  });

  it('keeps agents out of channel and number setup, as the web routes do', async () => {
    const { ex, whatsapp } = build();
    await expect(
      ex.dispatch(actor('agent'), 'delete_whatsapp_instance', {
        instanceId: 'wa-1',
        confirm: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(whatsapp.deleteInstance).not.toHaveBeenCalled();
  });

  it('needs confirm before deleting a number', async () => {
    const { ex, whatsapp } = build();
    await expect(
      ex.dispatch(actor('owner'), 'delete_whatsapp_instance', {
        instanceId: 'wa-1',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await ex.dispatch(actor('owner'), 'delete_whatsapp_instance', {
      instanceId: 'wa-1',
      migrateToId: 'wa-2',
      confirm: true,
    });
    expect(whatsapp.deleteInstance).toHaveBeenCalledWith(
      'org-1',
      'wa-1',
      'wa-2',
    );
  });

  it('never returns Instagram app secrets, but shows a new verify token', async () => {
    const { ex } = build();
    const saved = (await ex.dispatch(
      actor('owner'),
      'connect_instagram_account',
      {
        appId: 'app',
        pageId: 'page',
        instagramAccountId: 'ig',
      },
    )) as Record<string, unknown>;
    expect(JSON.stringify(saved)).not.toContain('super-secret-value');
    expect(JSON.stringify(saved)).not.toContain('token-value-1234');
    expect(JSON.stringify(saved)).not.toContain('verify-abc');
    const token = await ex.dispatch(
      actor('admin'),
      'generate_instagram_verify_token',
      {
        instanceId: 'ig-1',
      },
    );
    expect(token).toEqual({ instanceId: 'ig-1', verifyToken: 'new-verify' });
  });

  it('lets only an owner or admin sync the Meta catalogue', async () => {
    const { ex, metaCatalog } = build();
    await expect(
      ex.dispatch(actor('manager'), 'sync_meta_catalog', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await ex.dispatch(actor('admin'), 'sync_meta_catalog', {});
    expect(metaCatalog.syncNow).toHaveBeenCalledWith('org-1');
  });

  it('passes only string fields to the Meta Ads connection', async () => {
    const { ex, metaAds } = build();
    await ex.dispatch(actor('manager'), 'update_meta_ads_connection', {
      enabled: true,
      adAccountId: ' act_1 ',
      pageId: { bad: true },
      syncIntervalMinutes: 30,
    });
    expect(metaAds.update).toHaveBeenCalledWith('org-1', {
      enabled: true,
      adAccountId: 'act_1',
      syncIntervalMinutes: 30,
    });
  });

  it('falls back to the day view for an unknown command center period', async () => {
    const { ex, commandCenter } = build();
    await ex.dispatch(actor('agent'), 'get_command_center', { period: 'week' });
    expect(commandCenter.getSnapshot).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      'agent',
      'day',
    );
  });
});
