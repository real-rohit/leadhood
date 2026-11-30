import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';

const CACHE_MS = 60_000;

/** The first chat label that is on the org's stop list (case-insensitive), or null. */
export function matchStopLabel(
  labels: unknown,
  stopLabels: string[],
): string | null {
  if (!Array.isArray(labels) || !stopLabels.length) return null;
  const stop = new Set(stopLabels.map((l) => l.trim().toLowerCase()));
  for (const l of labels)
    if (typeof l === 'string' && stop.has(l.trim().toLowerCase())) return l;
  return null;
}

export function cleanStopLabels(raw: unknown): string[] {
  const out: string[] = [];
  for (const l of Array.isArray(raw) ? raw : []) {
    const v = typeof l === 'string' ? l.trim().slice(0, 80) : '';
    if (v && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out.slice(0, 50);
}

/**
 * Chat labels that switch the AI off for a chat ("Non-Stone Business", "Auto-Reply", …):
 * no AI reply, no handoff / holding message, no follow-up — enforced in code, whatever the
 * prompt says. Stored in organizations.settings.aiStopLabels.
 */
@Injectable()
export class AiStopLabelsService {
  private readonly cache = new Map<string, { at: number; labels: string[] }>();

  constructor(private readonly db: DatabaseService) {}

  async get(organizationId: string): Promise<string[]> {
    const hit = this.cache.get(organizationId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.labels;
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const labels = cleanStopLabels((org?.settings as Record<string, unknown>)?.aiStopLabels);
    if (this.cache.size > 2000) this.cache.clear();
    this.cache.set(organizationId, { at: Date.now(), labels });
    return labels;
  }

  async save(organizationId: string, raw: unknown): Promise<string[]> {
    const labels = cleanStopLabels(raw);
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    await this.db.db
      .update(organizations)
      .set({
        settings: { ...((org?.settings as Record<string, unknown>) || {}), aiStopLabels: labels },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    this.cache.delete(organizationId);
    return labels;
  }

  /** The stop label on this chat, if any. */
  async stoppedBy(organizationId: string, chatLabels: unknown): Promise<string | null> {
    return matchStopLabel(chatLabels, await this.get(organizationId));
  }
}
