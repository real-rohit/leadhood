/**
 * The discovery test set (D6) scores engines through `DiscoveryEngine`. This one (`d4-media`) runs
 * photo cases through the D4 photo path and corrects voice transcripts before today's text search;
 * text cases go to today's engine unchanged, so a score difference comes from the media part only.
 * Registered at module start when the test-set registry is in the app (it is optional).
 */
import { mediaFileName } from '../../../ai-eval/discovery/engines/today.engine.js';
import type {
  DiscoveryCase,
  DiscoveryEngine,
  EngineOutput,
} from '../../../ai-eval/discovery/discovery-eval.types.js';
import { CLAIMABLE_VERDICTS, type StatedRequirement } from './contracts.js';
import type { DiscoveryMediaService } from './discovery-media.service.js';
import {
  resolveDiscoveryMediaSettings,
  type DiscoveryMediaSettings,
} from './media-settings.util.js';

/** What the customer said in words, as the case's search arguments carry it (colour, budget). */
export function statedFromCase(c: DiscoveryCase): StatedRequirement | null {
  const a = c.searchArgs || ({} as DiscoveryCase['searchArgs']);
  const values: StatedRequirement['values'] = [];
  if (a.color && a.color.trim())
    values.push({
      key: 'base_colour',
      value: a.color.trim().toLowerCase(),
      standing: 'said',
    });
  const priceMax = a.price?.maxPrice ? Number(a.price.maxPrice) : null;
  const priceMin = a.price?.minPrice ? Number(a.price.minPrice) : null;
  return values.length || priceMax || priceMin
    ? { values, priceMax, priceMin }
    : null;
}

export class D4MediaEvalEngine implements DiscoveryEngine {
  readonly id = 'd4-media';
  readonly label =
    'Engine v2 media path (D4): photo kind, attributes, multi-photo verdicts, voice name correction';
  readonly estimatedUsdPerCase = 0.004;
  /** Overrides for comparison runs (e.g. verdictBy vision); merged over the org's saved settings. */
  overrides: Partial<DiscoveryMediaSettings> = {};

  constructor(
    private readonly media: DiscoveryMediaService,
    private readonly today: () => DiscoveryEngine | undefined,
  ) {}

  private photoRef(c: DiscoveryCase) {
    const p = c.request.photo;
    if (!p?.storageKey) return null;
    const base = process.env.AI_EVAL_MEDIA_URL;
    return base
      ? {
          url: `${base.replace(/\/$/, '')}/${mediaFileName(p.storageKey)}`,
          mimeType: p.mimeType,
        }
      : { storageKey: p.storageKey, mimeType: p.mimeType };
  }

  async search(
    organizationId: string,
    c: DiscoveryCase,
  ): Promise<EngineOutput> {
    const t0 = Date.now();
    const today = this.today();
    if (c.modality === 'voice' && c.request.voiceTranscript && today) {
      const fixed = await this.media.correctVoiceText(
        organizationId,
        c.request.voiceTranscript,
      );
      let query = c.searchArgs?.query || '';
      for (const ch of fixed.changes)
        query = query.replace(
          new RegExp(ch.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'),
          ch.to,
        );
      const out = await today.search(organizationId, {
        ...c,
        searchArgs: { ...c.searchArgs, query },
      });
      return {
        ...out,
        note: fixed.changes.length
          ? `corrected: ${fixed.changes.map((x) => `${x.from}→${x.to}`).join(', ')}`
          : out.note,
      };
    }
    const ref = this.photoRef(c);
    if (c.modality !== 'photo' || !ref) {
      if (!today)
        return {
          answer: 'none',
          productIds: [],
          outcome: 'no_today_engine',
          latencyMs: 0,
        };
      return today.search(organizationId, c);
    }
    const { settings } = await this.media.getSettings(organizationId);
    const s = resolveDiscoveryMediaSettings({ ...settings, ...this.overrides });
    const r = await this.media.analyzePhoto(
      organizationId,
      ref,
      s,
      statedFromCase(c),
    );
    const claim = r.candidates.filter((x) => CLAIMABLE_VERDICTS.has(x.verdict));
    const similar = r.candidates.filter(
      (x) => x.verdict === 'very_similar' || x.verdict === 'similar',
    );
    const answer: EngineOutput['answer'] = !r.searched
      ? 'none'
      : claim.length
        ? 'match'
        : similar.length
          ? 'partial'
          : 'none';
    return {
      answer,
      productIds: (claim.length ? [...claim, ...similar] : similar)
        .map((x) => x.productId)
        .slice(0, 12),
      outcome: !r.searched
        ? `photo_${r.kind.kind}`
        : claim.length
          ? 'photo_same'
          : similar.length
            ? 'photo_similar'
            : 'photo_none',
      latencyMs: Date.now() - t0,
      costUsd: r.costUsd,
      note: `kind=${r.kind.kind}:${r.kind.confidence} total=${r.timings.totalMs}ms kind=${r.timings.kindMs} read=${r.timings.readMs} embed=${r.timings.embedMs} search=${r.timings.searchMs} verdict=${r.timings.verdictMs}`,
    };
  }
}
