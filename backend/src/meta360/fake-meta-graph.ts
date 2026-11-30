import { randomInt } from 'node:crypto';
import { of, throwError } from 'rxjs';

/** A random id made of digits only, like Meta's (never starts with 0). */
export function digits(length: number): string {
  let out = String(randomInt(1, 10));
  while (out.length < length) out += String(randomInt(0, 10));
  return out;
}

export type GraphCall = {
  method: 'GET' | 'POST';
  /** Path after the Graph version, e.g. "/me/accounts". */
  path: string;
  version: string;
  token: string | null;
  params: Record<string, any>;
  body: unknown;
};

type Handler = (call: GraphCall) => unknown;

/** What Meta answers when a call is refused: the shape the app's error readers expect. */
export function graphError(message: string, code = 100) {
  return { message, response: { data: { error: { message, code, type: 'OAuthException', fbtrace_id: 'TRACE' } } } };
}

/**
 * Stand-in for graph.facebook.com behind `HttpService` (Meta 360 test suite). Nothing leaves the
 * process: every call is recorded and answered from the routes set up by the test. An unknown
 * path is refused like Meta refuses an object the token cannot see.
 */
export class FakeMetaGraph {
  readonly calls: GraphCall[] = [];
  /** Every Conversions API event Meta "accepted", in order. */
  readonly capiEvents: Array<Record<string, any>> = [];
  private readonly routes = new Map<string, Handler>();
  private readonly noLeadAccess = new Set<string>();
  private capiFailures: string[] = [];

  readonly http = {
    get: jest.fn((url: string, config: { params?: Record<string, any> } = {}) => this.answer('GET', url, config.params, undefined)),
    post: jest.fn((url: string, body: unknown, config: { params?: Record<string, any> } = {}) =>
      this.answer('POST', url, config.params, body),
    ),
  };

  on(method: 'GET' | 'POST', path: string, handler: Handler | unknown) {
    this.routes.set(`${method} ${path}`, typeof handler === 'function' ? (handler as Handler) : () => handler);
    return this;
  }

  private answer(method: 'GET' | 'POST', url: string, params: Record<string, any> = {}, body: unknown) {
    const m = /^https:\/\/graph\.facebook\.com\/(v[\d.]+)(\/.*)$/.exec(url);
    if (!m) return throwError(() => new Error(`Not a Graph API call: ${url}`));
    const call: GraphCall = {
      method,
      version: m[1],
      path: m[2],
      token: typeof params.access_token === 'string' ? params.access_token : null,
      params,
      body,
    };
    this.calls.push(call);
    const handler = this.routes.get(`${method} ${call.path}`);
    if (!handler) return throwError(() => graphError(`(#100) Unsupported ${method.toLowerCase()} request for ${call.path}`));
    try {
      return of({ data: handler(call) });
    } catch (err) {
      return throwError(() => err);
    }
  }

  /** One Facebook account with a business, a Page (+ Instagram), an ad account, WhatsApp, catalog and dataset. */
  account(a: {
    businessToken: string;
    business: { id: string; name: string };
    page: { id: string; name: string; token: string; instagram?: { id: string; username: string } };
    adAccount: { id: string; name: string; currency: string };
    waba: { id: string; name: string; phoneNumberId: string };
    catalog: { id: string; name: string };
    dataset: { id: string; name: string };
  }) {
    const page = {
      id: a.page.id,
      name: a.page.name,
      access_token: a.page.token,
      ...(a.page.instagram ? { instagram_business_account: { id: a.page.instagram.id, username: a.page.instagram.username } } : {}),
    };
    const act = { id: `act_${a.adAccount.id}`, account_id: a.adAccount.id, name: a.adAccount.name, currency: a.adAccount.currency, account_status: 1 };
    const scopes = [
      'business_management', 'pages_show_list', 'pages_read_engagement', 'pages_manage_metadata', 'pages_messaging',
      'pages_manage_ads', 'pages_manage_posts', 'pages_manage_engagement', 'pages_read_user_content', 'leads_retrieval',
      'ads_management', 'ads_read', 'catalog_management', 'instagram_basic', 'instagram_manage_messages',
      'instagram_manage_comments', 'whatsapp_business_management', 'whatsapp_business_messaging',
    ];
    this.on('GET', '/oauth/access_token', { access_token: a.businessToken })
      .on('GET', '/debug_token', {
        data: {
          type: 'SYSTEM_USER',
          is_valid: true,
          expires_at: 0,
          user_id: '900000000000001',
          scopes,
          granular_scopes: [
            { scope: 'business_management', target_ids: [a.business.id] },
            { scope: 'pages_messaging', target_ids: [a.page.id] },
            { scope: 'leads_retrieval', target_ids: [a.page.id] },
            { scope: 'ads_management', target_ids: [a.adAccount.id] },
            { scope: 'whatsapp_business_management', target_ids: [a.waba.id] },
            { scope: 'catalog_management', target_ids: [a.catalog.id] },
          ],
        },
      })
      .on('GET', '/me', { id: '900000000000001', name: 'Leadhood System User' })
      .on('GET', '/me/businesses', { data: [a.business] })
      .on('GET', '/me/accounts', { data: [page] })
      .on('GET', '/me/adaccounts', { data: [act] })
      .on('GET', `/${a.business.id}/owned_whatsapp_business_accounts`, {
        data: [
          {
            id: a.waba.id,
            name: a.waba.name,
            phone_numbers: { data: [{ id: a.waba.phoneNumberId, display_phone_number: '+91 90000 00001', verified_name: 'Stone' }] },
          },
        ],
      })
      .on('GET', `/${a.business.id}/owned_product_catalogs`, { data: [a.catalog] })
      .on('GET', `/act_${a.adAccount.id}/adspixels`, { data: [a.dataset] })
      // Page object: also how a business token is exchanged for the Page token.
      .on('GET', `/${a.page.id}`, page)
      .on('POST', `/${a.page.id}/subscribed_apps`, { success: true })
      .on('POST', `/${a.dataset.id}/events`, (call: GraphCall) => this.capi(call));
    return this;
  }

  /** A lead-form submission Meta will hand out for GET /{leadgen id}. */
  lead(lead: { id: string } & Record<string, any>) {
    return this.on('GET', `/${lead.id}`, (call: GraphCall) => {
      if (call.token && this.noLeadAccess.has(call.token)) {
        throw graphError('(#200) Requires leads_retrieval permission to read this lead', 200);
      }
      return lead;
    });
  }

  /** A token without lead permission (e.g. the older publishing sign-in's Page token). */
  refuseLeadReadsWith(token: string) {
    this.noLeadAccess.add(token);
    return this;
  }

  /** The next `count` Conversions API posts are refused with this message. */
  failCapiPosts(count: number, message: string) {
    this.capiFailures = Array.from({ length: count }, () => message);
    return this;
  }

  private capi(call: GraphCall) {
    const failure = this.capiFailures.shift();
    if (failure) throw graphError(failure, 2);
    const body = JSON.parse(String(call.body)) as { data: Array<Record<string, any>> };
    this.capiEvents.push(...body.data);
    return { events_received: body.data.length, messages: [], fbtrace_id: 'TRACE' };
  }
}
