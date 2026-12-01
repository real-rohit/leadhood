import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { users } from '../../core/database/schema/users.js';
import {
  resolveAppConfig,
  type ResolvedTasksPage,
} from '../../shared/policies/member-app-config.js';
import { parseMembershipSettings } from '../../shared/utils/membership-settings.util.js';
import { isTaskManager } from '../task-engine/utils/access.util.js';
import { loadTeamPowers } from '../task-engine/utils/team-powers.util.js';

/** A member seen through someone else's eyes: the Tasks page exactly as that member gets it. */
export interface ViewedMember {
  user: { id: string; name: string | null; role: string };
  /** Their Tasks page settings and card parts (member-app-config), as resolved for them. */
  tasks: ResolvedTasksPage;
  tasksCard: Record<string, string[]>;
  /** The viewer may also do their work (fill a step's form for them). */
  canAct: boolean;
}

/**
 * "Viewing as": an owner / admin / manager, or a team role that sees (or fills for) a member,
 * opens the Tasks page as that member — the same tabs, filters, cards and tasks.
 */
@Injectable()
export class TasksViewAsService {
  constructor(private readonly dbService: DatabaseService) {}

  async member(
    organizationId: string,
    viewer: { id: string; role: string },
    targetUserId: string,
  ): Promise<ViewedMember> {
    const manager = isTaskManager(viewer.role);
    const powers = manager
      ? null
      : await loadTeamPowers(this.dbService.db, organizationId, viewer.id);
    const maySee =
      manager ||
      !!powers?.seeIds.includes(targetUserId) ||
      !!powers?.fillIds.includes(targetUserId);
    if (!maySee) {
      throw new ForbiddenException('You cannot open the tasks of this member');
    }
    const [row] = await this.dbService.db
      .select({
        id: users.id,
        name: users.name,
        role: organizationMemberships.role,
        allowedNavSections: organizationMemberships.allowedNavSections,
        skipDeviceHealthGate: organizationMemberships.skipDeviceHealthGate,
        settings: organizationMemberships.settings,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, targetUserId),
          isNull(organizationMemberships.blockedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Member not found');
    const config = resolveAppConfig({
      role: row.role,
      allowedNavSections: row.allowedNavSections,
      skipDeviceHealthGate: row.skipDeviceHealthGate,
      settings: parseMembershipSettings(row.settings),
    });
    return {
      user: { id: row.id, name: row.name, role: String(row.role) },
      tasks: config.tasks,
      tasksCard: config.tasksCard,
      canAct: manager || !!powers?.fillIds.includes(targetUserId),
    };
  }
}
