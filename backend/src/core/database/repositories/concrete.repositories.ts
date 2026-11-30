import { Injectable } from '@nestjs/common';
import { BaseRepository } from './base.repository.js';
import { DatabaseService } from '../database.service.js';
import { eq, and } from 'drizzle-orm';
import {
  organizations,
  users,
  conversations,
  messages,
  leads,
  tasks,
  notifications,
} from '../schema/index.js';

@Injectable()
export class OrganizationsRepository extends BaseRepository<
  typeof organizations
> {
  constructor(dbService: DatabaseService) {
    super(dbService, organizations);
  }

  async findBySlug(slug: string, options?: { includeDeleted?: boolean }) {
    const filters = this.getBaseFilters(undefined, options?.includeDeleted);
    filters.push(eq(this.table.slug, slug));
    const results = await this.db
      .select()
      .from(this.table)
      .where(and(...filters))
      .limit(1);
    return results[0] || null;
  }
}

@Injectable()
export class UsersRepository extends BaseRepository<typeof users> {
  constructor(dbService: DatabaseService) {
    super(dbService, users);
  }

  async findByEmail(email: string, options?: { includeDeleted?: boolean }) {
    const filters = this.getBaseFilters(undefined, options?.includeDeleted);
    filters.push(eq(this.table.email, email));
    const results = await this.db
      .select()
      .from(this.table)
      .where(and(...filters))
      .limit(1);
    return results[0] || null;
  }
}

@Injectable()
export class ConversationsRepository extends BaseRepository<
  typeof conversations
> {
  constructor(dbService: DatabaseService) {
    super(dbService, conversations);
  }
}

@Injectable()
export class MessagesRepository extends BaseRepository<typeof messages> {
  constructor(dbService: DatabaseService) {
    super(dbService, messages);
  }
}

@Injectable()
export class LeadsRepository extends BaseRepository<typeof leads> {
  constructor(dbService: DatabaseService) {
    super(dbService, leads);
  }
}

@Injectable()
export class TasksRepository extends BaseRepository<typeof tasks> {
  constructor(dbService: DatabaseService) {
    super(dbService, tasks);
  }
}

@Injectable()
export class NotificationsRepository extends BaseRepository<
  typeof notifications
> {
  constructor(dbService: DatabaseService) {
    super(dbService, notifications);
  }
}
