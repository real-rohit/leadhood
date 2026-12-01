import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { MCP_TRADING_SOURCING_TOOLS } from './mcp-trading-sourcing.tools.js';
import { toolTier, toolTierInfo } from '../ai-employees/policy/tiers.js';
import { extractSendChecks, isSendGuardTool } from '../ai-employees/send-guard/send-guard-recipients.util.js';

const CONTRACT_A = [
  'create_trade_deal',
  'get_trade_deal',
  'list_trade_deals',
  'rank_vendors_for_item',
  'send_rfq',
  'list_vendor_quotes',
  'pick_quote',
  'calculate_landed_cost',
  'send_customer_quote',
  'relay_question',
  'list_relay_threads',
  'negotiate',
  'get_trading_settings',
  'update_trading_settings',
];
const SENDS = ['send_rfq', 'send_customer_quote', 'relay_question', 'negotiate'];

describe('MCP trading sourcing tools (part A)', () => {
  it('exposes exactly the contract names, all in the catalog', () => {
    expect(MCP_TRADING_SOURCING_TOOLS.map((t) => t.name).sort()).toEqual([...CONTRACT_A].sort());
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const n of CONTRACT_A) expect(names.has(n)).toBe(true);
  });

  it('dispatches every tool and offers dryRun on every write', () => {
    const src = readFileSync(join(process.cwd(), 'src/modules/mcp/mcp-trading-sourcing.executor.ts'), 'utf8');
    for (const t of MCP_TRADING_SOURCING_TOOLS) {
      expect(src).toContain(`case '${t.name}':`);
      if (!t.annotations?.readOnlyHint) expect([t.name, Object.keys((t.inputSchema as { properties: object }).properties)]).toEqual([t.name, expect.arrayContaining(['dryRun'])]);
    }
  });

  it('tiers sends at T3, reads at T0 (vendor / customer text taints), pick at T5, settings at T7', () => {
    for (const n of SENDS) expect([n, toolTier(n)]).toEqual([n, 3]);
    for (const n of ['get_trade_deal', 'list_vendor_quotes', 'list_relay_threads']) expect(toolTierInfo(n)).toMatchObject({ tier: 0, taints: true });
    for (const n of ['list_trade_deals', 'rank_vendors_for_item', 'calculate_landed_cost', 'get_trading_settings']) expect([n, toolTier(n)]).toEqual([n, 0]);
    expect(toolTier('create_trade_deal')).toBe(2);
    expect(toolTier('pick_quote')).toBe(5);
    expect(toolTier('update_trading_settings')).toBe(7);
  });

  it('puts every send through the customer send guard with its recipient', () => {
    for (const n of SENDS) expect(isSendGuardTool(n)).toBe(true);
    expect(extractSendChecks('send_rfq', { dealItemId: 'i', vendorLeadIds: ['v1', 'v2'] })[0]).toMatchObject({ channel: 'vendor_outreach', recipients: [{ leadId: 'v1' }, { leadId: 'v2' }] });
    expect(extractSendChecks('send_customer_quote', { dealId: 'd' })[0]).toMatchObject({ channel: 'whatsapp', lookup: { kind: 'trade_deal', id: 'd' } });
    expect(extractSendChecks('relay_question', { dealId: 'd', question: 'q' })[0].lookup).toEqual({ kind: 'trade_deal', id: 'd' });
    expect(extractSendChecks('negotiate', { dealId: 'd', side: 'vendor', offer: 140 })[0]).toMatchObject({ channel: 'vendor_outreach', lookup: { kind: 'trade_deal_vendor', id: 'd' } });
  });
});
