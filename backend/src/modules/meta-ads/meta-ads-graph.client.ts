import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import type {
  MetaInsightRow,
  MetaLeadAdsLead,
  MetaLeadgenForm,
} from './meta-ads.types.js';
import { normalizeAdAccountId } from './meta-ads.types.js';
import { META_PAGE_MESSAGING_SUBSCRIBED_FIELDS } from '../../shared/utils/meta-webhook-messaging.util.js';

/** A failed Graph call with Meta's error code / subcode kept, so callers can tell setup errors apart. */
export class MetaGraphError extends Error {
  constructor(
    message: string,
    readonly code: number | null = null,
    readonly subcode: number | null = null,
    readonly fbtraceId: string | null = null,
  ) {
    super(message);
    this.name = 'MetaGraphError';
  }

  static from(detail: unknown): MetaGraphError {
    const e = detail && typeof detail === 'object' ? (detail as any).error : null;
    if (!e) return new MetaGraphError(typeof detail === 'object' ? JSON.stringify(detail) : String(detail));
    const num = (v: unknown) => (typeof v === 'number' ? v : v != null && /^\d+$/.test(String(v)) ? Number(v) : null);
    return new MetaGraphError(
      [e.error_user_title, e.error_user_msg || e.message].filter(Boolean).join(': ') || 'Meta error',
      num(e.code),
      num(e.error_subcode),
      e.fbtrace_id || null,
    );
  }
}

const META_LEAD_FIELDS =
  'created_time,id,ad_id,ad_name,campaign_id,campaign_name,adset_id,adset_name,form_id,field_data,platform,is_organic';

@Injectable()
export class MetaAdsGraphClient {
  private readonly logger = new Logger(MetaAdsGraphClient.name);
  private readonly API_VERSION = 'v21.0';

  constructor(private readonly httpService: HttpService) {}

  private async get<T>(
    path: string,
    accessToken: string,
    params: Record<string, string | number | undefined> = {},
  ): Promise<T> {
    const url = `https://graph.facebook.com/${this.API_VERSION}/${path.replace(/^\//, '')}`;
    try {
      const response = await lastValueFrom(
        this.httpService.get(url, {
          params: {
            ...params,
            access_token: accessToken,
          },
        }),
      );
      return response.data as T;
    } catch (error: any) {
      const detail = error.response?.data || error.message;
      this.logger.error(`Meta Graph GET ${path} failed`, detail);
      throw new Error(
        typeof detail === 'object'
          ? detail?.error?.message || JSON.stringify(detail)
          : String(detail),
      );
    }
  }

  async testConnection(accessToken: string, adAccountId: string) {
    const act = normalizeAdAccountId(adAccountId);
    const account = await this.get<{ id?: string; name?: string; account_id?: string }>(
      act,
      accessToken,
      { fields: 'id,name,account_id,currency' },
    );
    return {
      ok: true,
      adAccountId: account.id || act,
      name: account.name || null,
      currency: (account as any).currency || null,
    };
  }

  /**
   * System User / user tokens cannot call /{page-id}/leadgen_forms.
   * Exchange for a Page Access Token when the system user has the Page assigned.
   */
  async getPageAccessToken(
    pageId: string,
    userOrSystemToken: string,
  ): Promise<string> {
    const page = await this.get<{ access_token?: string; id?: string }>(
      pageId,
      userOrSystemToken,
      { fields: 'access_token,id,name' },
    );
    if (!page.access_token) {
      throw new Error(
        'Could not obtain Page Access Token. Assign the Page to the System User and grant page access.',
      );
    }
    return page.access_token;
  }

  async listLeadgenForms(
    pageId: string,
    accessToken: string,
  ): Promise<MetaLeadgenForm[]> {
    const forms: MetaLeadgenForm[] = [];
    let urlPath: string | null = `${pageId}/leadgen_forms`;
    let params: Record<string, string | number | undefined> = {
      fields: 'id,name,status',
      limit: 100,
    };

    while (urlPath) {
      const page = await this.get<{
        data?: MetaLeadgenForm[];
        paging?: { next?: string; cursors?: { after?: string } };
      }>(urlPath, accessToken, params);

      forms.push(...(page.data || []));

      if (page.paging?.cursors?.after && page.data?.length) {
        params = {
          fields: 'id,name,status',
          limit: 100,
          after: page.paging.cursors.after,
        };
        urlPath = `${pageId}/leadgen_forms`;
      } else {
        urlPath = null;
      }
    }

    return forms;
  }

  /** One lead-form submission by its leadgen id (leadgen webhook). Needs a token with leads_retrieval. */
  async getLead(leadgenId: string, accessToken: string): Promise<MetaLeadAdsLead> {
    return this.get<MetaLeadAdsLead>(leadgenId, accessToken, { fields: META_LEAD_FIELDS });
  }

  /**
   * Subscribe the Leadhood app to the Page's webhook fields, `leadgen` included, so new form leads
   * arrive in real time. Returns the Graph error text instead of throwing.
   */
  async subscribePageLeadgen(pageId: string, pageAccessToken: string): Promise<{ ok: boolean; error?: string }> {
    const url = `https://graph.facebook.com/${this.API_VERSION}/${pageId}/subscribed_apps`;
    try {
      await lastValueFrom(
        this.httpService.post(url, null, {
          params: { access_token: pageAccessToken, subscribed_fields: META_PAGE_MESSAGING_SUBSCRIBED_FIELDS.join(',') },
        }),
      );
      return { ok: true };
    } catch (error: any) {
      const detail = error.response?.data?.error?.message || error.message || 'Subscribe failed';
      this.logger.warn(`Could not subscribe page ${pageId} to leadgen: ${detail}`);
      return { ok: false, error: String(detail).slice(0, 300) };
    }
  }

  async listFormLeads(
    formId: string,
    accessToken: string,
    sinceUnix?: number,
  ): Promise<MetaLeadAdsLead[]> {
    const leads: MetaLeadAdsLead[] = [];
    const fields = META_LEAD_FIELDS;
    let after: string | undefined;
    let guard = 0;

    while (guard < 50) {
      guard += 1;
      const params: Record<string, string | number | undefined> = {
        fields,
        limit: 100,
        after,
      };
      if (sinceUnix) {
        params.filtering = JSON.stringify([
          {
            field: 'time_created',
            operator: 'GREATER_THAN',
            value: sinceUnix,
          },
        ]);
      }

      const page = await this.get<{
        data?: MetaLeadAdsLead[];
        paging?: { cursors?: { after?: string } };
      }>(`${formId}/leads`, accessToken, params);

      leads.push(...(page.data || []));
      after = page.paging?.cursors?.after;
      if (!after || !page.data?.length) break;
    }

    return leads;
  }

  async listInsights(
    adAccountId: string,
    accessToken: string,
    opts: {
      level: 'ad' | 'adset' | 'campaign';
      since: string;
      until: string;
    },
  ): Promise<MetaInsightRow[]> {
    const act = normalizeAdAccountId(adAccountId);
    const rows: MetaInsightRow[] = [];
    let after: string | undefined;
    let guard = 0;

    const fields =
      opts.level === 'ad'
        ? 'ad_id,ad_name,campaign_id,campaign_name,adset_id,adset_name,spend,impressions,clicks,date_start,date_stop'
        : opts.level === 'adset'
          ? 'adset_id,adset_name,campaign_id,campaign_name,spend,impressions,clicks,date_start,date_stop'
          : 'campaign_id,campaign_name,spend,impressions,clicks,date_start,date_stop';

    while (guard < 50) {
      guard += 1;
      const page = await this.get<{
        data?: MetaInsightRow[];
        paging?: { cursors?: { after?: string } };
      }>(`${act}/insights`, accessToken, {
        level: opts.level,
        fields,
        time_increment: 1,
        time_range: JSON.stringify({ since: opts.since, until: opts.until }),
        limit: 500,
        after,
      });

      rows.push(...(page.data || []));
      after = page.paging?.cursors?.after;
      if (!after || !page.data?.length) break;
    }

    return rows;
  }

  /**
   * Conversions API: POST events to a dataset (pixel). `body` is the JSON text from
   * capiRequestBody. Meta answers { events_received, messages, fbtrace_id }.
   */
  async postCapiEvents(
    datasetId: string,
    accessToken: string,
    body: string,
  ): Promise<{ events_received?: number; messages?: string[]; fbtrace_id?: string }> {
    const url = `https://graph.facebook.com/${this.API_VERSION}/${encodeURIComponent(datasetId)}/events`;
    try {
      const response = await lastValueFrom(
        this.httpService.post(url, body, {
          params: { access_token: accessToken },
          headers: { 'Content-Type': 'application/json' },
          timeout: 30000,
        }),
      );
      return response.data;
    } catch (error: any) {
      const detail = error.response?.data || error.message;
      this.logger.error(`Meta CAPI POST ${datasetId}/events failed`, detail);
      throw MetaGraphError.from(detail);
    }
  }

  /**
   * The dataset of a WhatsApp Business Account (click-to-WhatsApp events go there). GET returns
   * it when one exists; create=true POSTs to make it (Meta returns the existing one if there is).
   * Needs whatsapp_business_management + whatsapp_business_manage_events on the token.
   */
  async wabaDataset(wabaId: string, accessToken: string, create = false): Promise<unknown> {
    const url = `https://graph.facebook.com/${this.API_VERSION}/${encodeURIComponent(wabaId)}/dataset`;
    try {
      const response = await lastValueFrom(
        create
          ? this.httpService.post(url, null, { params: { access_token: accessToken }, timeout: 30000 })
          : this.httpService.get(url, { params: { access_token: accessToken }, timeout: 30000 }),
      );
      return response.data;
    } catch (error: any) {
      const detail = error.response?.data || error.message;
      this.logger.error(`Meta ${create ? 'POST' : 'GET'} ${wabaId}/dataset failed`, detail);
      throw MetaGraphError.from(detail);
    }
  }
}
