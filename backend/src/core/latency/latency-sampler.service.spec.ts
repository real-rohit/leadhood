import { LatencySampler } from './latency-sampler.service.js';

describe('LatencySampler', () => {
  it('records http samples and ranks slow routes by p95 without growing unbounded', () => {
    const s = new LatencySampler();
    s.recordHttp('GET', '/api/inbox?x=1', 200, 80);
    s.recordHttp('GET', '/api/work-targets?periodType=day', 200, 2400);
    s.recordHttp('GET', '/api/work-targets?periodType=day', 200, 1800);
    s.recordHttp('POST', '/api/inbox/messages', 201, 40);
    s.recordHttp('GET', '/api/ops/api-latency', 200, 5);

    const snap = s.snapshot();
    expect(snap.overall.count).toBe(4);
    expect(snap.routes[0]?.key).toContain('/work-targets');
    expect(snap.routes[0]?.p95Ms).toBeGreaterThanOrEqual(1800);
    expect(snap.slow.some((h) => h.ms >= 1000)).toBe(true);
    expect(snap.routes.every((r) => !r.key.includes('api-latency'))).toBe(true);
    const slowBucket = snap.timeline.find((b) => b.slowestMs >= 1000);
    expect(slowBucket?.slowestKey).toContain('/work-targets');
    expect(slowBucket?.count).toBeGreaterThan(0);
  });

  it('keeps upstream product-api rows separate from CRM http', () => {
    const s = new LatencySampler();
    s.recordUpstream('product-api', 'POST /indexes/products/search', 200, 900);
    const snap = s.snapshot();
    expect(snap.upstream[0]?.key).toContain('product-api');
    expect(snap.overall.count).toBe(0);
  });
});
