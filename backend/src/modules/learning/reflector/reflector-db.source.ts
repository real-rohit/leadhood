import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { withOrg } from '../learning-db.util.js';
import {
  buildConversations,
  parseJsonRows,
  reflectorQueries,
  type RawLead,
  type RawMessage,
  type ReflectorDataSource,
} from './reflector-data.source.js';
import { loadBusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.query.js';
import type { BusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.util.js';

/**
 * The backend's reflector source: the two read-only queries of reflector-data.source.ts over the app
 * database. Replaced by an episodes-backed source when P7 is merged (same interface).
 */
@Injectable()
export class DbReflectorDataSource implements ReflectorDataSource {
  private readonly logger = new Logger(DbReflectorDataSource.name);

  constructor(private readonly database: DatabaseService) {}

  private rows(res: any): unknown[] {
    return Array.isArray(res) ? res : (res?.rows ?? []);
  }

  async conversations(
    organizationId: string,
    sinceMs: number,
    settings: { progressStages?: string[]; notBuyerLabels?: string[] } = {},
  ) {
    const q = reflectorQueries(organizationId, sinceMs);
    const [leads, msgs] = await withOrg(
      this.database.db,
      organizationId,
      async (tx) => [
        parseJsonRows<RawLead>(this.rows(await tx.execute(sql.raw(q.leads)))),
        parseJsonRows<RawMessage>(
          this.rows(await tx.execute(sql.raw(q.messages))),
        ),
      ],
    );
    const vocab = await this.vocabulary(organizationId);
    return buildConversations(leads, msgs, sinceMs, {
      vocab,
      progressStages: settings.progressStages,
      notBuyerLabels: settings.notBuyerLabels,
    });
  }

  vocabulary(organizationId: string): Promise<BusinessVocabulary> {
    return loadBusinessVocabulary(this.database, organizationId);
  }

  async notStockedNames(organizationId: string): Promise<string[]> {
    const q = reflectorQueries(organizationId, Date.now());
    try {
      const rows = await withOrg(this.database.db, organizationId, async (tx) =>
        parseJsonRows<{ name: string }>(
          this.rows(await tx.execute(sql.raw(q.notStocked))),
        ),
      );
      return rows.map((r) => r.name).filter(Boolean);
    } catch (err: any) {
      // No catalogue knowledge table / rows: the report simply has no "not stocked" line.
      this.logger.debug(
        `not-stocked names unavailable: ${err?.message || err}`,
      );
      return [];
    }
  }
}
