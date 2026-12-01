import {
  outboundSendAuditFromRequest,
  safeOutboundSendAuditFromRequest,
  fillOutboundSendAudit,
  outboundContentPreview,
} from './outbound-send-audit.util.js';

describe('outboundSendAuditFromRequest', () => {
  it('reads X-Client, forwarded IP, device id, and user-agent', () => {
    const audit = outboundSendAuditFromRequest({
      ip: '10.0.0.1',
      headers: {
        'x-client': 'mobile',
        'x-forwarded-for': '203.0.113.9, 10.0.0.1',
        'x-device-id': 'abcd1234',
        'user-agent': 'Dart/3.5 (dart:io)',
      },
    });
    expect(audit).toEqual({
      client: 'mobile',
      clientIp: '203.0.113.9',
      deviceId: 'abcd1234',
      userAgent: 'Dart/3.5 (dart:io)',
    });
  });

  it('infers mobile from Dart user-agent when X-Client is missing', () => {
    const audit = outboundSendAuditFromRequest({
      headers: { 'user-agent': 'Dart/3.5 (dart:io)' },
    });
    expect(audit.client).toBe('mobile');
  });

  it('honors forced client over headers', () => {
    const audit = outboundSendAuditFromRequest(
      { headers: { 'x-client': 'web' } },
      'action_card',
    );
    expect(audit.client).toBe('action_card');
  });

  it('does not throw on missing request', () => {
    expect(safeOutboundSendAuditFromRequest(undefined)?.client).toBe('unknown');
    expect(safeOutboundSendAuditFromRequest({})?.client).toBe('unknown');
  });
});

describe('fillOutboundSendAudit', () => {
  it('keeps an explicit client', () => {
    expect(
      fillOutboundSendAudit({ client: 'mobile', clientIp: '1.1.1.1' }, 'user-1')
        .client,
    ).toBe('mobile');
  });

  it('maps system senders', () => {
    expect(fillOutboundSendAudit({}, 'system').client).toBe('system');
    expect(fillOutboundSendAudit({}, 'system_agent').client).toBe(
      'system_agent',
    );
  });

  it('maps action-card sentVia', () => {
    expect(
      fillOutboundSendAudit({ sentVia: 'action_card' }, 'agent-1').client,
    ).toBe('action_card');
  });
});

describe('outboundContentPreview', () => {
  it('flattens whitespace and truncates', () => {
    expect(outboundContentPreview('a\n\nb', 80)).toBe('a b');
    expect(outboundContentPreview('x'.repeat(90), 80).endsWith('…')).toBe(true);
  });
});
