import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  McpOnboardingExecutor,
  hideSecrets,
  qrDataUrl,
} from './mcp-onboarding.executor.js';
import { MCP_ONBOARDING_TOOLS } from './mcp-onboarding.tools.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import { OnboardingService } from '../onboarding/onboarding.service.js';

const TOKEN = 'EAAGm0PX4ZCpsBAKZCZBsecretTOKEN1234567890';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';

function make() {
  const rows = [
    {
      id: 'i1',
      name: 'Sales',
      provider: 'evolution',
      providerInstanceId: 'org_org_1',
      status: 'QR_REQUIRED',
      phoneNumber: null,
      qrCode: '2@raw-qr-text',
      metadata: {},
      createdAt: new Date('2026-11-10T10:00:00Z'),
    },
    {
      id: 'i2',
      name: 'DT',
      provider: 'doubletick',
      providerInstanceId: 'org_org_2',
      status: 'CONNECTED',
      phoneNumber: '919800000000',
      metadata: { apiKey: 'dt-secret-key-123456' },
      createdAt: new Date('2026-11-01T10:00:00Z'),
    },
  ];
  const wa = {
    createInstance: jest.fn(async (_org: string, name: string) => ({
      id: 'i9',
      name,
      provider: 'evolution',
      providerInstanceId: 'org_org_9',
      status: 'QR_REQUIRED',
      metadata: {},
      qrCode: null,
    })),
    getQrCode: jest.fn(async () => ({
      qrcode: PNG,
      pairingCode: null,
      status: 'QR_REQUIRED',
    })),
    getConnectionStatus: jest.fn(async () => ({ status: 'CONNECTED' })),
    getInstances: jest.fn(async () => rows),
    connectMetaCloudManual: jest.fn(
      async (
        _org: string,
        input: { wabaId: string; phoneNumberId: string },
      ) => ({
        id: 'm1',
        name: 'Cloud',
        provider: 'meta_cloud',
        providerInstanceId: input.phoneNumberId,
        status: 'CONNECTED',
        phoneNumber: '919811111111',
        // A service bug or a future field must still never reach the answer.
        metadata: {
          wabaId: input.wabaId,
          accessToken: TOKEN,
          connectedVia: 'manual',
        },
      }),
    ),
  };
  const evo = { getQrCode: jest.fn(async (): Promise<unknown> => null) };
  const onboarding = {
    getStatus: jest.fn(async () => ({
      role: 'owner',
      steps: [{ id: 'products', done: false, stage: 'today' }],
      groups: [{ id: 'today', stepIds: ['products'] }],
      checklistVersion: 2,
      orgOnboarding: { dismissedSteps: [] },
      userOnboarding: { completedSteps: [] },
    })),
  };
  const moduleRef = {
    get: jest.fn((type: unknown) => {
      if (type === WhatsappInstancesService) return wa;
      if (type === EvolutionApiClient) return evo;
      if (type === OnboardingService) return onboarding;
      throw new Error('unexpected service');
    }),
  };
  const exec = new McpOnboardingExecutor(moduleRef as never);
  return { exec, wa, evo, onboarding };
}

const owner = { organizationId: 'org', userId: 'u1', role: 'owner' } as never;
const manager = {
  organizationId: 'org',
  userId: 'u3',
  role: 'manager',
} as never;
const agent = { organizationId: 'org', userId: 'u2', role: 'agent' } as never;

describe('MCP_ONBOARDING_TOOLS', () => {
  it('has the five tools; create / QR / connect are writes, status and checklist are reads', () => {
    const byName = Object.fromEntries(
      MCP_ONBOARDING_TOOLS.map((t) => [t.name, t]),
    );
    expect(Object.keys(byName).sort()).toEqual(
      [
        'connect_meta_cloud_manual',
        'create_whatsapp_instance',
        'get_whatsapp_connect_status',
        'get_whatsapp_qr',
        'get_setup_checklist',
      ].sort(),
    );
    for (const n of [
      'create_whatsapp_instance',
      'get_whatsapp_qr',
      'connect_meta_cloud_manual',
    ]) {
      expect(byName[n].scope).toBe('settings.write');
      expect(byName[n].annotations?.readOnlyHint).toBe(false);
    }
    expect(byName.get_whatsapp_connect_status.scope).toBe('settings.read');
    expect(byName.get_whatsapp_connect_status.annotations?.readOnlyHint).toBe(
      true,
    );
  });
});

describe('get_setup_checklist', () => {
  it('is a read and returns the Setup page checklist with its groups, without the per-user state', async () => {
    const def = MCP_ONBOARDING_TOOLS.find(
      (t) => t.name === 'get_setup_checklist',
    )!;
    expect(def.scope).toBe('settings.read');
    expect(def.annotations?.readOnlyHint).toBe(true);
    const { exec, onboarding } = make();
    const out: any = await exec.dispatch(owner, 'get_setup_checklist', {});
    expect(onboarding.getStatus).toHaveBeenCalledWith('u1', 'org', 'owner');
    expect(out.checklistVersion).toBe(2);
    expect(out.groups[0].stepIds).toEqual(['products']);
    expect(out.steps[0].stage).toBe('today');
    expect(out.userOnboarding).toBeUndefined();
    expect(out.orgOnboarding).toBeUndefined();
  });
});

describe('McpOnboardingExecutor — role checks', () => {
  it.each([
    'create_whatsapp_instance',
    'get_whatsapp_qr',
    'connect_meta_cloud_manual',
  ])('a sales agent cannot %s', async (tool) => {
    const { exec, wa } = make();
    await expect(
      exec.dispatch(agent, tool, {
        name: 'X',
        instanceId: 'i1',
        wabaId: '1',
        phoneNumberId: '2',
        accessToken: TOKEN,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(wa.createInstance).not.toHaveBeenCalled();
    expect(wa.getQrCode).not.toHaveBeenCalled();
    expect(wa.connectMetaCloudManual).not.toHaveBeenCalled();
  });

  it('owner and manager can add a WhatsApp Web number (same rule as the app)', async () => {
    const { exec, wa } = make();
    const res: any = await exec.dispatch(owner, 'create_whatsapp_instance', {
      name: 'Sales 2',
    });
    expect(wa.createInstance).toHaveBeenCalledWith(
      'org',
      'Sales 2',
      'evolution',
      undefined,
      undefined,
      'full',
    );
    expect(res.instance).toMatchObject({
      id: 'i9',
      status: 'QR_REQUIRED',
      provider: 'evolution',
    });
    expect(res.instance.metadata).toBeUndefined();
    await exec.dispatch(manager, 'create_whatsapp_instance', {
      name: 'Status',
      purpose: 'status_only',
    });
    expect(wa.createInstance).toHaveBeenLastCalledWith(
      'org',
      'Status',
      'evolution',
      undefined,
      undefined,
      'status_only',
    );
  });

  it('refuses other providers and a bad purpose', async () => {
    const { exec, wa } = make();
    await expect(
      exec.dispatch(owner, 'create_whatsapp_instance', {
        name: 'X',
        provider: 'doubletick',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      exec.dispatch(owner, 'create_whatsapp_instance', {
        name: 'X',
        purpose: 'spy',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(wa.createInstance).not.toHaveBeenCalled();
  });

  it('an agent may read status, but only of numbers the app shows them', async () => {
    const { exec, wa } = make();
    wa.getInstances.mockResolvedValueOnce([] as never);
    await expect(
      exec.dispatch(agent, 'get_whatsapp_connect_status', { instanceId: 'i1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(wa.getInstances).toHaveBeenCalledWith('org', {
      userId: 'u2',
      role: 'agent',
    });
    expect(wa.getConnectionStatus).not.toHaveBeenCalled();
  });
});

describe('McpOnboardingExecutor — Meta token is write-only', () => {
  it('connect_meta_cloud_manual never echoes the token', async () => {
    const { exec, wa } = make();
    const res = await exec.dispatch(owner, 'connect_meta_cloud_manual', {
      wabaId: '111',
      phoneNumberId: '222',
      accessToken: TOKEN,
    });
    expect(wa.connectMetaCloudManual).toHaveBeenCalledWith('org', {
      wabaId: '111',
      phoneNumberId: '222',
      accessToken: TOKEN,
      name: undefined,
    });
    expect(JSON.stringify(res)).not.toContain(TOKEN);
    expect(res).toMatchObject({
      connected: true,
      instance: { id: 'm1', wabaId: '111', connectedVia: 'manual' },
    });
  });

  it('an error from the service never carries the token', async () => {
    const { exec, wa } = make();
    wa.connectMetaCloudManual.mockRejectedValueOnce(
      new BadRequestException(
        `Could not reach this WhatsApp number on Meta: bad token ${TOKEN}`,
      ),
    );
    const err: any = await exec
      .dispatch(owner, 'connect_meta_cloud_manual', {
        wabaId: '111',
        phoneNumberId: '222',
        accessToken: TOKEN,
      })
      .catch((e) => e);
    expect(err.getStatus()).toBe(400);
    expect(String(err.message)).not.toContain(TOKEN);
    expect(JSON.stringify(err.getResponse())).not.toContain(TOKEN);
    expect(String(err.message)).toContain('[hidden]');

    wa.connectMetaCloudManual.mockRejectedValueOnce(
      new Error(`socket hang up ${TOKEN}`),
    );
    const err2: any = await exec
      .dispatch(owner, 'connect_meta_cloud_manual', {
        wabaId: '111',
        phoneNumberId: '222',
        accessToken: TOKEN,
      })
      .catch((e) => e);
    expect(String(err2.message)).not.toContain(TOKEN);
  });

  it('status lists never return keys or tokens', async () => {
    const { exec } = make();
    const res: any = await exec.dispatch(
      owner,
      'get_whatsapp_connect_status',
      {},
    );
    const text = JSON.stringify(res);
    expect(text).not.toContain('dt-secret-key-123456');
    expect(text).not.toContain('raw-qr-text');
    expect(res.total).toBe(2);
    expect(res.connectedCount).toBe(1);
    expect(res.items[0].id).toBe('i1'); // newest first
  });
});

describe('McpOnboardingExecutor — get_whatsapp_qr', () => {
  it('returns a data-URL picture when Evolution gives one', async () => {
    const { exec } = make();
    const res: any = await exec.dispatch(owner, 'get_whatsapp_qr', {
      instanceId: 'i1',
    });
    expect(res).toMatchObject({ ready: true, connected: false, image: PNG });
    expect(res.image.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('turns raw QR text into the PNG Evolution also sends', async () => {
    const { exec, wa, evo } = make();
    wa.getQrCode.mockResolvedValueOnce({
      qrcode: '2@raw-qr-text',
      pairingCode: null,
      status: 'CONNECTING',
    });
    evo.getQrCode.mockResolvedValueOnce({ code: '2@raw-qr-text', base64: PNG });
    const res: any = await exec.dispatch(owner, 'get_whatsapp_qr', {
      instanceId: 'i1',
    });
    expect(evo.getQrCode).toHaveBeenCalledWith('org_org_1');
    expect(res).toMatchObject({ ready: true, image: PNG });
  });

  it('says clearly when the code is not ready', async () => {
    const { exec, wa } = make();
    wa.getQrCode.mockResolvedValueOnce({
      qrcode: null,
      pairingCode: null,
      status: 'QR_REQUIRED',
    } as never);
    const res: any = await exec.dispatch(owner, 'get_whatsapp_qr', {
      instanceId: 'i1',
    });
    expect(res.ready).toBe(false);
    expect(res.image).toBeNull();
    expect(res.message).toMatch(/not ready/i);
  });

  it('says so when the number is already connected', async () => {
    const { exec, wa } = make();
    wa.getQrCode.mockResolvedValueOnce({
      qrcode: null,
      pairingCode: null,
      status: 'CONNECTED',
    } as never);
    const res: any = await exec.dispatch(owner, 'get_whatsapp_qr', {
      instanceId: 'i1',
    });
    expect(res).toMatchObject({ ready: false, connected: true, image: null });
  });

  it('gives a pairing code when a phone number is passed', async () => {
    const { exec, wa } = make();
    wa.getQrCode.mockResolvedValueOnce({
      qrcode: null,
      pairingCode: 'ABCD1234',
      status: 'CONNECTING',
    } as never);
    const res: any = await exec.dispatch(owner, 'get_whatsapp_qr', {
      instanceId: 'i1',
      number: '+91 98000 00000',
    });
    expect(wa.getQrCode).toHaveBeenCalledWith('org', 'i1', '+91 98000 00000');
    expect(res).toMatchObject({
      ready: true,
      pairingCode: 'ABCD1234',
      image: null,
    });
  });
});

describe('helpers', () => {
  it('qrDataUrl keeps data URLs, wraps bare PNG base64, drops raw QR text', () => {
    expect(qrDataUrl(PNG)).toBe(PNG);
    expect(qrDataUrl('iVBORw0KGgo=')).toBe(
      'data:image/png;base64,iVBORw0KGgo=',
    );
    expect(qrDataUrl('2@abc,def,1')).toBeNull();
    expect(qrDataUrl(null)).toBeNull();
  });

  it('hideSecrets removes every copy of the secret', () => {
    expect(hideSecrets(`a ${TOKEN} b ${TOKEN}`, [TOKEN])).toBe(
      'a [hidden] b [hidden]',
    );
  });
});
