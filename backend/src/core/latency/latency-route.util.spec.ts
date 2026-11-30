import {
  classifyUpstreamHost,
  httpRequestPath,
  normalizeHttpRoute,
  percentile,
  shouldSkipHttpSample,
} from './latency-route.util.js';

describe('normalizeHttpRoute', () => {
  it('strips query and /api prefix, collapses uuids', () => {
    expect(
      normalizeHttpRoute(
        '/api/inbox/conversations/a1b2c3d4-e5f6-7890-abcd-ef1234567890?page=1',
      ),
    ).toBe('/inbox/conversations/:id');
  });

  it('uses the pathname from an absolute upstream URL', () => {
    expect(
      normalizeHttpRoute(
        'https://n8n-evolution-api.example.host/chat/markMessageAsRead/org_e062021f-560c-4bf0-84c8-b45d1fb07cba_1789550803650',
      ),
    ).toBe('/chat/markMessageAsRead/:instance');
  });
});

describe('httpRequestPath', () => {
  it('ignores mounted leftover `/` and uses originalUrl', () => {
    expect(
      httpRequestPath({
        url: '/',
        originalUrl: '/api/work-targets?periodType=day',
      }),
    ).toBe('/api/work-targets?periodType=day');
  });

  it('uses Fastify routerPath when url was stripped', () => {
    expect(
      httpRequestPath({
        url: '/',
        routeOptions: { url: '/api/inbox/:id' },
      }),
    ).toBe('/api/inbox/:id');
  });
});

describe('shouldSkipHttpSample', () => {
  it('skips the latency endpoint so polling does not pollute stats', () => {
    expect(shouldSkipHttpSample('/api/ops/api-latency')).toBe(true);
    expect(shouldSkipHttpSample('/inbox', 'GET')).toBe(false);
    expect(shouldSkipHttpSample('/inbox', 'OPTIONS')).toBe(true);
  });
});

describe('classifyUpstreamHost', () => {
  it('labels known third-party hosts', () => {
    expect(classifyUpstreamHost('https://public.doubletick.io/whatsapp/message/text')).toBe(
      'doubletick',
    );
    expect(classifyUpstreamHost('https://evo.example.com/message/sendText')).toBe(
      'evolution',
    );
  });
});

describe('percentile', () => {
  it('returns 0 for empty and p95 of a sorted list', () => {
    expect(percentile([], 95)).toBe(0);
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30);
  });
});
