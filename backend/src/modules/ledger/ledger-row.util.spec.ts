import { resolveLedgerSettings } from './contracts.js';
import {
  buildLedgerRow,
  ledgerHashOk,
  stableStringify,
} from './ledger-row.util.js';
import { ledgerToolCall, ledgerToolResult } from './ledger-tools.util.js';
import { redactLegacyPayload } from './ledger.service.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const LEAD = '22222222-2222-4222-8222-222222222222';

describe('ledger row', () => {
  it('hashes the same content the same way, whatever the key order', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(
      stableStringify({ a: { c: 3, d: 2 }, b: 1 }),
    );
    const at = '2026-11-24T10:00:00.000Z';
    const a = buildLedgerRow(
      {
        organizationId: ORG,
        type: 'outcome',
        sourceRef: 'leads:x',
        payload: { a: 1, b: 2 },
        at,
      },
      false,
    );
    const b = buildLedgerRow(
      {
        organizationId: ORG,
        type: 'outcome',
        sourceRef: 'leads:x',
        payload: { b: 2, a: 1 },
        at,
      },
      false,
    );
    expect(a.hash).toBe(b.hash);
  });

  it('defaults the dedupe key to type + source ref and drops bad ids', () => {
    const r = buildLedgerRow(
      {
        organizationId: ORG,
        type: 'human_reply',
        leadId: 'not-a-uuid',
        sourceRef: 'messages:9',
      },
      false,
    );
    expect(r.dedupeKey).toBe('human_reply:messages:9');
    expect(r.leadId).toBeNull();
  });

  it('uses the legacy payload only while the ledger is off', () => {
    const e = {
      organizationId: ORG,
      type: 'inbound_message' as const,
      payload: { chars: 2 },
      legacyPayload: { content: 'hi' },
    };
    expect(buildLedgerRow(e, true).payload).toEqual({ content: 'hi' });
    expect(buildLedgerRow(e, false).payload).toEqual({ chars: 2 });
  });

  it('detects a changed row; lead / chat links set to null do not count as a change', () => {
    const r = buildLedgerRow(
      {
        organizationId: ORG,
        type: 'outcome',
        leadId: LEAD,
        sourceRef: 'leads:x',
        payload: { kind: 'won' },
      },
      false,
    );
    const stored = { ...r, createdAt: new Date(r.createdAt) };
    expect(ledgerHashOk(stored)).toBe(true);
    expect(ledgerHashOk({ ...stored, leadId: null })).toBe(true);
    expect(ledgerHashOk({ ...stored, payload: { kind: 'lost' } })).toBe(false);
    expect(ledgerHashOk({ ...stored, hash: null })).toBeNull();
  });

  it('settings default to off, 24 months, archive off; retention is clamped', () => {
    expect(resolveLedgerSettings(undefined)).toEqual({
      enabled: false,
      retentionMonths: 24,
      archiveEnabled: false,
    });
    expect(resolveLedgerSettings({ retentionMonths: 1 }).retentionMonths).toBe(
      6,
    );
    expect(
      resolveLedgerSettings({ retentionMonths: 999 }).retentionMonths,
    ).toBe(120);
  });

  it('old message rows show a preview, not the whole text', () => {
    const long = 'x'.repeat(500);
    const p = redactLegacyPayload('inbound_message', {
      content: long,
      channel: 'whatsapp',
    });
    expect(String(p.content).length).toBe(120);
    expect(p.contentChars).toBe(500);
    expect(redactLegacyPayload('outcome', { content: long })).toEqual({
      content: long,
    });
  });
});

describe('ledger tool events', () => {
  const tc = {
    id: 'call_1',
    function: { name: 'search_products', arguments: '{"q":"white marble"}' },
  };

  it('tool_call keeps the name and an argument hash, not the arguments', () => {
    const e = ledgerToolCall(ORG, LEAD, tc);
    expect(e.type).toBe('tool_call');
    expect(e.payload).toMatchObject({
      tool: 'search_products',
      toolCallId: 'call_1',
      argsChars: 20,
    });
    expect(JSON.stringify(e.payload)).not.toContain('white marble');
    expect(e.dedupeKey).toBe('tool_call:call_1');
  });

  it('tool_result reads ok / error from the tool message', () => {
    const okMsg = [
      { role: 'tool', tool_call_id: 'call_1', content: '{"success":true}' },
    ];
    const errMsg = [
      {
        role: 'tool',
        tool_call_id: 'call_1',
        content: '{"error":"Invalid tool arguments"}',
      },
    ];
    expect(ledgerToolResult(ORG, LEAD, tc, okMsg).payload?.ok).toBe(true);
    expect(ledgerToolResult(ORG, LEAD, tc, errMsg).payload?.ok).toBe(false);
    expect(ledgerToolResult(ORG, LEAD, tc, []).payload?.ok).toBeNull();
  });
});
