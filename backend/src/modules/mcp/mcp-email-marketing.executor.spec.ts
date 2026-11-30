import 'reflect-metadata';
import { McpEmailMarketingExecutor } from './mcp-email-marketing.executor.js';
import { EmailMarketingSettingsService } from '../email-marketing/services/email-marketing-settings.service.js';
import { MCP_EMAIL_MARKETING_TOOLS } from './mcp-email-marketing.tools.js';
import { TOOL_TIERS } from '../ai-employees/policy/tool-tiers.js';

const owner = { organizationId: 'org', userId: 'owner-1', role: 'owner', scopes: ['*'], apiKeyId: 'key' };
const agent = { ...owner, userId: 'agent-1', role: 'agent' };

function make() {
  const campaigns = {
    sendNow: jest.fn(async () => ({ status: 'sending' })),
    schedule: jest.fn(async () => ({ status: 'scheduled' })),
    preview: jest.fn(async () => ({ subject: 'S', text: 'T', html: '<html>long</html>' })),
    aiDraftCampaign: jest.fn(async () => ({ campaign: { id: 'c1' } })),
  };
  const audiences = { listUnsubscribes: jest.fn(async () => []), setPreference: jest.fn(async () => ({})) };
  const settings = Object.create(EmailMarketingSettingsService.prototype);
  const cold = { status: jest.fn(async () => ({ sendingOn: false, enabled: false })) };
  const ex = new McpEmailMarketingExecutor(campaigns as any, {} as any, audiences as any, settings, cold as any);
  return { ex, campaigns, audiences, cold };
}

describe('MCP email marketing tools', () => {
  it('sending and scheduling need confirm=true', async () => {
    const { ex, campaigns } = make();
    await expect(ex.dispatch(owner as any, 'send_email_campaign', { campaignId: 'c1' })).rejects.toThrow(/confirm/i);
    expect(campaigns.sendNow).not.toHaveBeenCalled();
    await ex.dispatch(owner as any, 'send_email_campaign', { campaignId: 'c1', confirm: true });
    expect(campaigns.sendNow).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org', role: 'owner' }), 'c1');
    await expect(ex.dispatch(owner as any, 'schedule_email_campaign', { campaignId: 'c1', scheduledAt: '2030-01-01T10:00:00Z' })).rejects.toThrow(/confirm/i);
  });

  it('agents cannot read the unsubscribe list or change consent', async () => {
    const { ex, audiences } = make();
    await expect(ex.dispatch(agent as any, 'list_email_unsubscribes', {})).rejects.toThrow(/Agents/);
    await expect(ex.dispatch(agent as any, 'set_email_consent', { email: 'a@b.com', status: 'unsubscribed' })).rejects.toThrow(/Agents/);
    expect(audiences.setPreference).not.toHaveBeenCalled();
  });

  it('subscribing an address back needs confirm; preview leaves HTML out unless asked', async () => {
    const { ex } = make();
    await expect(ex.dispatch(owner as any, 'set_email_consent', { email: 'a@b.com', status: 'subscribed' })).rejects.toThrow(/confirm/i);
    expect(await ex.dispatch(owner as any, 'preview_email', { campaignId: 'c1' })).toEqual({ subject: 'S', text: 'T', htmlLength: 17 });
  });

  it('drafting is free, sending is a mass send for AI employees', () => {
    expect(TOOL_TIERS.write_email_ai[0]).toBe(0);
    expect(TOOL_TIERS.draft_email_campaign_ai[0]).toBeLessThanOrEqual(2);
    for (const t of ['send_email_campaign', 'schedule_email_campaign', 'resume_email_campaign']) expect(TOOL_TIERS[t][0]).toBe(4);
    for (const t of MCP_EMAIL_MARKETING_TOOLS) expect(TOOL_TIERS[t.name]).toBeDefined();
  });

  it('get_cold_email reads the cold email status (nothing to switch over MCP)', async () => {
    const { ex, cold } = make();
    await expect(ex.dispatch(owner, 'get_cold_email', {})).resolves.toMatchObject({ sendingOn: false });
    expect(cold.status).toHaveBeenCalledWith(owner.organizationId);
  });
});
