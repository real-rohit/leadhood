import { Injectable } from '@nestjs/common';
import { metaGraphVersion } from '../../evolution/providers/meta-cloud-env.js';
import { isInstagramLoginToken } from '../../instagram/utils/instagram-token.util.js';

/** A Graph API refusal, with Meta's own code so callers can explain it in plain words. */
export class MetaGraphError extends Error {
  constructor(
    message: string,
    readonly code: number | null = null,
    readonly subcode: number | null = null,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'MetaGraphError';
  }

  /** The token lacks a permission, or the app has no access to the feature yet. */
  get isPermission(): boolean {
    return (
      this.code === 10 ||
      this.code === 200 ||
      this.code === 190 ||
      (this.code !== null && this.code >= 200 && this.code < 300) ||
      /permission|not authorized|does not have access/i.test(this.message)
    );
  }
}

export const facebookGraphBase = () => `https://graph.facebook.com/${metaGraphVersion()}`;

/** Instagram-login tokens live on graph.instagram.com, Page tokens on graph.facebook.com. */
export const graphBaseForToken = (token: string) =>
  isInstagramLoginToken(token)
    ? `https://graph.instagram.com/${metaGraphVersion()}`
    : facebookGraphBase();

type Params = Record<string, string | number | boolean | undefined | null>;

/** One thin Graph client for the social suite (one Graph version, one error shape, easy to mock). */
@Injectable()
export class MetaGraphClient {
  async get<T = any>(url: string, token: string, params: Params = {}): Promise<T> {
    return this.call<T>('GET', url, token, params);
  }

  async post<T = any>(url: string, token: string, body: Params | Record<string, unknown> = {}): Promise<T> {
    return this.call<T>('POST', url, token, {}, body);
  }

  async delete<T = any>(url: string, token: string): Promise<T> {
    return this.call<T>('DELETE', url, token);
  }

  private async call<T>(
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    token: string,
    params: Params = {},
    body?: Record<string, unknown>,
  ): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    qs.set('access_token', token);
    let res: Response;
    try {
      res = await fetch(`${url}${url.includes('?') ? '&' : '?'}${qs.toString()}`, {
        method,
        ...(body
          ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
        signal: AbortSignal.timeout(25_000),
      });
    } catch (err) {
      throw new MetaGraphError(`Meta did not answer: ${(err as Error).message}`);
    }
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok || json?.error) {
      const e = json?.error ?? {};
      throw new MetaGraphError(
        String(e.error_user_msg || e.message || `Meta refused the request (${res.status})`).slice(0, 400),
        typeof e.code === 'number' ? e.code : null,
        typeof e.error_subcode === 'number' ? e.error_subcode : null,
        res.status,
      );
    }
    return json as T;
  }
}
