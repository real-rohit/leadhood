import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { users } from '../../../core/database/schema/users.js';
import { seedLeadhoodSample, type SampleDb } from '../../../scripts/leadhood-sample-data.js';

/**
 * Showcase hosts only: builds the Leadhood sample workspace (scripts/leadhood-sample-data.ts:
 * services, three hunts, a lead pipeline with notes, WhatsApp chats, tasks, an owner and two
 * agents, all fictional) once, for LEADHOOD_SAMPLE_WORKSPACE_EMAIL with
 * LEADHOOD_SAMPLE_WORKSPACE_PASSWORD. Does nothing when either is unset or the login exists.
 */
@Injectable()
export class SampleWorkspaceService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SampleWorkspaceService.name);

  constructor(private readonly database: DatabaseService) {}

  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    const email = (process.env.LEADHOOD_SAMPLE_WORKSPACE_EMAIL || '').trim().toLowerCase();
    const password = process.env.LEADHOOD_SAMPLE_WORKSPACE_PASSWORD || '';
    if (!email || !password) return;
    try {
      const [taken] = await this.database.db.select({ id: users.id }).from(users).where(inArray(users.email, [email])).limit(1);
      if (taken) return;
      const { counts } = await seedLeadhoodSample(this.database.db as unknown as SampleDb, email, password);
      this.logger.log(`Sample workspace ready: ${counts.leads} leads, ${counts.hunts} hunts, ${counts.chats} chats, ${counts.tasks} tasks`);
    } catch (err) {
      this.logger.warn(`Sample workspace was not created: ${(err as Error).message}`);
    }
  }
}
