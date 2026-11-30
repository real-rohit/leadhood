import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../../core/redis/redis.service.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import {
  type EvolutionMessageKey,
  lidDigits,
  lidPhonePair,
  needsLidPhone,
  phoneJidFromRecords,
} from '../utils/evolution-lid.util.js';

const MAP_TTL_SECONDS = 180 * 24 * 3600;
const MISS_TTL_SECONDS = 10 * 60;

/**
 * Remembers which phone number each WhatsApp LID belongs to (per Evolution instance), so a
 * message that arrives with only `…@lid` can still be matched to the right customer.
 */
@Injectable()
export class EvolutionLidMapService {
  private readonly logger = new Logger(EvolutionLidMapService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly evolutionApi: EvolutionApiClient,
  ) {}

  private mapKey(instanceName: string, lid: string) {
    return `evo_lid_pn:${instanceName}:${lid}`;
  }

  private missKey(instanceName: string, lid: string) {
    return `evo_lid_pn_miss:${instanceName}:${lid}`;
  }

  /** Save the LID → phone pair when this key carries both. */
  async remember(instanceName: string, key: EvolutionMessageKey | undefined | null) {
    const pair = lidPhonePair(key);
    if (!instanceName || !pair) return;
    try {
      await this.redis.set(this.mapKey(instanceName, pair.lid), pair.phoneJid, MAP_TTL_SECONDS);
    } catch (err: any) {
      this.logger.debug(`LID map save failed: ${err?.message || err}`);
    }
  }

  /** Save pairs from every 1:1 message in an Evolution upsert payload. */
  async rememberFromPayload(payload: any) {
    const instanceName = String(payload?.instance || '');
    if (!instanceName) return;
    for (const msg of payloadMessages(payload)) {
      await this.remember(instanceName, msg?.key);
    }
  }

  /**
   * The phone jid for a LID chat: our map first, then the chat's own history in Evolution.
   * Returns null when no message of that chat ever carried the number.
   */
  async resolve(instanceName: string, lidJid: string): Promise<string | null> {
    const lid = lidDigits(lidJid);
    if (!instanceName || !lid) return null;
    try {
      const cached = await this.redis.get(this.mapKey(instanceName, lid));
      if (cached) return cached;
      if (await this.redis.get(this.missKey(instanceName, lid))) return null;
    } catch {
      /* Redis down: still try Evolution */
    }
    const records = await this.evolutionApi.findMessages(instanceName, lidJid, 100);
    const phoneJid = phoneJidFromRecords(records);
    try {
      if (phoneJid) {
        await this.redis.set(this.mapKey(instanceName, lid), phoneJid, MAP_TTL_SECONDS);
      } else if (records) {
        await this.redis.set(this.missKey(instanceName, lid), '1', MISS_TTL_SECONDS);
      }
    } catch {
      /* best effort */
    }
    return phoneJid;
  }

  /**
   * Fill `key.remoteJidAlt` on 1:1 messages that only have a LID. Mutates the payload.
   * Returns how many messages are still without a phone number.
   */
  async fillMissingPhones(payload: any): Promise<number> {
    const instanceName = String(payload?.instance || '');
    let unresolved = 0;
    for (const msg of payloadMessages(payload)) {
      const key = msg?.key as EvolutionMessageKey | undefined;
      if (!key || !needsLidPhone(key)) continue;
      const phoneJid = await this.resolve(instanceName, String(key.remoteJid));
      if (phoneJid) key.remoteJidAlt = phoneJid;
      else unresolved += 1;
    }
    return unresolved;
  }
}

/** Messages inside an Evolution `messages.upsert` payload (single or batched). */
export function payloadMessages(payload: any): any[] {
  const data = payload?.data;
  const list = Array.isArray(data?.message) ? data.message : [data];
  return list.filter((m: any) => m && typeof m === 'object' && m.key);
}
