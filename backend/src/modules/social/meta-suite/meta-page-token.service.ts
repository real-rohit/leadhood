import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { isInstagramLoginToken } from '../../instagram/utils/instagram-token.util.js';
import { openStoredToken } from '../accounts/social-crypto.util.js';

export interface MetaPageToken {
  /** facebook = a Page (messenger_instances), instagram = an Instagram account (instagram_instances). */
  channel: 'facebook' | 'instagram';
  /** messenger_instances.id / instagram_instances.id */
  instanceId: string;
  name: string;
  pageId: string | null;
  igUserId: string | null;
  /** The account's own token (Page token, or the Instagram account's token). */
  token: string;
  /**
   * A Facebook Page token for this account, when there is one. Hashtag search, Business Discovery
   * and product tags only work with a Page token (graph.facebook.com), never an Instagram-login one.
   */
  pageToken: string | null;
}

type Row = {
  channel: 'facebook' | 'instagram';
  instance_id: string;
  name: string | null;
  page_id: string | null;
  ig_user_id: string | null;
  token: string | null;
  linked_page_token: string | null;
};

const toToken = (raw: Row): MetaPageToken | null => {
  // Page tokens are saved encrypted (Connect Meta, sealStoredToken); this raw SQL read must open them.
  const r: Row = {
    ...raw,
    token: raw.token ? openStoredToken(raw.token) || null : null,
    linked_page_token: raw.linked_page_token ? openStoredToken(raw.linked_page_token) || null : null,
  };
  if (!r.token) return null;
  const ownIsPageToken = !isInstagramLoginToken(r.token);
  return {
    channel: r.channel,
    instanceId: r.instance_id,
    name: r.name || (r.channel === 'facebook' ? 'Facebook Page' : 'Instagram'),
    pageId: r.page_id,
    igUserId: r.ig_user_id,
    token: r.token,
    pageToken: r.channel === 'facebook' ? r.token : r.linked_page_token || (ownIsPageToken ? r.token : null),
  };
};

/**
 * The ONE place the social suite reads Page / Instagram tokens. Today they live in
 * messenger_instances / instagram_instances.page_access_token; when the Meta 360 token service
 * (WS1) lands, only `accounts()` below changes.
 */
@Injectable()
export class MetaPageTokenService {
  constructor(private readonly database: DatabaseService) {}

  /** Every connected Page and Instagram account of the org that still has a token. */
  async accounts(organizationId: string): Promise<MetaPageToken[]> {
    const rows = (await this.database.db.execute(sql`
      select 'facebook' as channel, m.id::text as instance_id, m.name, m.page_id,
             null::text as ig_user_id, m.page_access_token as token, null::text as linked_page_token,
             m.updated_at
      from messenger_instances m
      where m.organization_id = ${organizationId} and m.page_access_token is not null
      union all
      select 'instagram' as channel, i.id::text as instance_id, i.name, i.page_id,
             coalesce(i.instagram_account_id, i.metadata->>'igUserId') as ig_user_id,
             i.page_access_token as token,
             (select m.page_access_token from messenger_instances m
               where m.organization_id = i.organization_id and m.page_id = i.page_id
                 and m.page_access_token is not null limit 1) as linked_page_token,
             i.updated_at
      from instagram_instances i
      where i.organization_id = ${organizationId} and i.page_access_token is not null
      order by updated_at desc
    `)) as unknown as Row[];
    return Array.from(rows)
      .map(toToken)
      .filter((t): t is MetaPageToken => Boolean(t));
  }

  /**
   * Token for one Page or Instagram account. `pageOrIgId` may be Meta's Page id, the Instagram
   * account id, or our instance id. Null when it is not connected (any more).
   */
  async getPageToken(organizationId: string, pageOrIgId: string): Promise<MetaPageToken | null> {
    const id = String(pageOrIgId || '').trim();
    if (!id) return null;
    const all = await this.accounts(organizationId);
    return (
      all.find((a) => a.instanceId === id) ??
      all.find((a) => a.channel === 'instagram' && a.igUserId === id) ??
      all.find((a) => a.channel === 'facebook' && a.pageId === id) ??
      all.find((a) => a.pageId === id) ??
      null
    );
  }

  /**
   * The Instagram business account to use for public-content features (hashtags, Business
   * Discovery, product tags): one that has a Page token. `instanceId` narrows it to one account.
   */
  async instagramWithPageToken(
    organizationId: string,
    instanceId?: string | null,
  ): Promise<(MetaPageToken & { pageToken: string; igUserId: string }) | null> {
    const all = (await this.accounts(organizationId)).filter(
      (a) => a.channel === 'instagram' && a.igUserId && (!instanceId || a.instanceId === instanceId),
    );
    const hit = all.find((a) => a.pageToken);
    return hit ? (hit as MetaPageToken & { pageToken: string; igUserId: string }) : null;
  }
}
