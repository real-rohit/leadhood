import { BadRequestException, Injectable } from '@nestjs/common';
import { metaGraphBaseUrl } from '../evolution/providers/meta-cloud-env.js';

export type GraphMethod = 'GET' | 'POST' | 'DELETE';

/** Graph error → one readable line (Meta's own user message when it has one). */
export function graphErrorMessage(body: any): string {
  const e = body?.error;
  if (!e) return 'Meta did not accept the request';
  return [e.error_user_title, e.error_user_msg || e.message].filter(Boolean).join(': ').slice(0, 500) || 'Meta did not accept the request';
}

/**
 * The one door to the Marketing API for the ads manager (Graph version from metaGraphVersion()).
 * Kept apart from the services so their specs can swap it for a recorded fake.
 */
@Injectable()
export class MetaAdsManagerGraph {
  async call(method: GraphMethod, path: string, token: string, params: Record<string, unknown> = {}): Promise<any> {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    body.set('access_token', token);
    const base = `${metaGraphBaseUrl()}/${path.replace(/^\//, '')}`;
    const res = await fetch(method === 'GET' ? `${base}?${body.toString()}` : base, method === 'GET' ? { method } : { method, body });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) throw new BadRequestException(graphErrorMessage(json));
    return json;
  }

  /** Every page of a list edge (bounded). */
  async list(path: string, token: string, params: Record<string, unknown> = {}, maxPages = 10): Promise<any[]> {
    const rows: any[] = [];
    let after: string | undefined;
    for (let i = 0; i < maxPages; i++) {
      const page = await this.call('GET', path, token, { ...params, ...(after ? { after } : {}) });
      rows.push(...(Array.isArray(page?.data) ? page.data : []));
      after = page?.paging?.cursors?.after;
      if (!after || !page?.paging?.next) break;
    }
    return rows;
  }
}
