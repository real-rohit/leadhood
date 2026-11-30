import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';

/** Webhook events a status-only number may still send in (connection state and QR only). */
const ALLOWED_EVENTS = new Set(['CONNECTION_UPDATE', 'QRCODE_UPDATED']);

/** Event name in any Evolution spelling ("connection.update", "CONNECTION_UPDATE") → upper snake. */
export function normalizeEvolutionEvent(event: string): string {
  return String(event || '').replace(/[.\s-]+/g, '_').toUpperCase();
}

export function allowedForStatusOnly(event: string): boolean {
  return ALLOWED_EVENTS.has(normalizeEvolutionEvent(event));
}

export class StatusOnlyNumberError extends Error {
  constructor(what: string) {
    super(`This WhatsApp number is set to "Status only": Leadhood does not ${what} with it`);
    this.name = 'StatusOnlyNumberError';
  }
}

/**
 * Which Evolution instances are "Status only" (cached for 30 s; saving the setting clears it).
 * Used before a webhook is stored and before any message call, so these numbers' chats never
 * reach the CRM and nothing but a Status is ever sent from them.
 */
@Injectable()
export class StatusOnlyNumbersService {
  private cache: { at: number; names: Set<string> } | null = null;
  private loading: Promise<Set<string>> | null = null;

  constructor(private readonly database: DatabaseService) {}

  invalidate() {
    this.cache = null;
  }

  async names(): Promise<Set<string>> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.names;
    if (!this.loading) {
      this.loading = this.database.db
        .select({ name: whatsappInstances.providerInstanceId })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.purpose, 'status_only'))
        .then((rows) => {
          const names = new Set(rows.map((r) => r.name).filter(Boolean) as string[]);
          this.cache = { at: Date.now(), names };
          return names;
        })
        .finally(() => {
          this.loading = null;
        });
    }
    return this.loading;
  }

  async isStatusOnly(providerInstanceId: string | null | undefined): Promise<boolean> {
    if (!providerInstanceId) return false;
    return (await this.names()).has(providerInstanceId);
  }

  /** Throws for a status-only number: every message call (send, read, history) goes through this. */
  async assertFull(providerInstanceId: string, what: string): Promise<void> {
    if (await this.isStatusOnly(providerInstanceId)) throw new StatusOnlyNumberError(what);
  }
}
