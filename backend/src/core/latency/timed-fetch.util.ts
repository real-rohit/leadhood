import type { LatencySampler } from './latency-sampler.service.js';
import { classifyUpstreamHost, normalizeHttpRoute } from './latency-route.util.js';

let sampler: LatencySampler | null = null;

export function bindLatencySampler(instance: LatencySampler) {
  sampler = instance;
}

/**
 * Drop-in fetch that records upstream latency. Safe if sampler is unbound
 * (tests / early boot) — then it is a plain fetch.
 */
export async function timedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  sourceHint?: string,
): Promise<Response> {
  const start = Date.now();
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  try {
    const res = await fetch(input, init);
    sampler?.recordUpstream(
      sourceHint || classifyUpstreamHost(url),
      `${(init?.method || 'GET').toUpperCase()} ${normalizeHttpRoute(url)}`,
      res.status,
      Date.now() - start,
    );
    return res;
  } catch (err) {
    sampler?.recordUpstream(
      sourceHint || classifyUpstreamHost(url),
      `${(init?.method || 'GET').toUpperCase()} ${normalizeHttpRoute(url)}`,
      0,
      Date.now() - start,
    );
    throw err;
  }
}
