import { Injectable } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import type { GraphAdInput } from './creative-tags.util.js';
import type { WeeklyIn } from './creative-learning.repository.js';

const VERSION = 'v21.0';
const BASE = `https://graph.facebook.com/${VERSION}`;

/** Fields of one ad and its creative (Marketing API, ads_read). */
export const AD_FIELDS =
  'id,name,status,adset_id,adset{id,name},campaign_id,campaign{id,name},' +
  'creative{id,object_type,title,body,image_url,image_hash,thumbnail_url,video_id,call_to_action_type,product_set_id,object_story_spec,asset_feed_spec}';

/** Weekly ad insights with reach and frequency (frequency = impressions / reach). */
export const WEEKLY_FIELDS =
  'ad_id,spend,impressions,reach,frequency,clicks,date_start,date_stop';

/**
 * Read-only Graph calls for creative learning: the ads with their creatives and weekly insights.
 * Goes through HttpService like MetaAdsGraphClient, so the Meta 360 fake Graph API answers it in
 * tests. Nothing here writes to Meta.
 */
@Injectable()
export class CreativeGraphReader {
  constructor(private readonly http: HttpService) {}

  private async get(
    path: string,
    token: string,
    params: Record<string, unknown>,
  ): Promise<any> {
    try {
      const res = await lastValueFrom(
        this.http.get(`${BASE}/${path.replace(/^\//, '')}`, {
          params: { ...params, access_token: token },
        }),
      );
      return res.data;
    } catch (err: any) {
      const e = err?.response?.data?.error ?? err;
      throw new Error(
        String(e?.message || 'Meta did not answer').slice(0, 300),
      );
    }
  }

  private async list(
    path: string,
    token: string,
    params: Record<string, unknown>,
    maxPages: number,
  ): Promise<any[]> {
    const rows: any[] = [];
    let after: string | undefined;
    for (let i = 0; i < maxPages; i++) {
      const page = await this.get(path, token, {
        ...params,
        ...(after ? { after } : {}),
      });
      rows.push(...(Array.isArray(page?.data) ? page.data : []));
      after = page?.paging?.cursors?.after;
      if (!after || !page?.paging?.next) break;
    }
    return rows;
  }

  async ads(act: string, token: string): Promise<GraphAdInput[]> {
    const rows = await this.list(
      `${act}/ads`,
      token,
      { fields: AD_FIELDS, limit: 200 },
      5,
    );
    return rows.map((r) => ({
      id: String(r.id),
      name: r.name ?? null,
      status: r.status ?? null,
      adset_id: r.adset_id ?? r.adset?.id ?? null,
      adset: r.adset ?? null,
      campaign_id: r.campaign_id ?? r.campaign?.id ?? null,
      campaign: r.campaign ?? null,
      creative: r.creative ?? null,
    }));
  }

  async weekly(
    act: string,
    token: string,
    since: string,
    until: string,
  ): Promise<WeeklyIn[]> {
    const rows = await this.list(
      `${act}/insights`,
      token,
      {
        level: 'ad',
        fields: WEEKLY_FIELDS,
        time_increment: 7,
        time_range: JSON.stringify({ since, until }),
        limit: 500,
      },
      10,
    );
    return rows
      .filter((r) => r.ad_id && r.date_start)
      .map((r) => ({
        adId: String(r.ad_id),
        weekStart: String(r.date_start).slice(0, 10),
        spend: Number(r.spend || 0),
        impressions: Number(r.impressions || 0),
        reach:
          r.reach === undefined || r.reach === null ? null : Number(r.reach),
        frequency:
          r.frequency === undefined || r.frequency === null
            ? null
            : Number(r.frequency),
        clicks: Number(r.clicks || 0),
      }));
  }
}
