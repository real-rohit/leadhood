import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import {
  canAccessAssignedUser,
  resolveTeamDataScope,
  type TeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { leads } from '../../core/database/schema/leads.js';
import type { EpisodeViewer } from './contracts.js';
import { UUID_RE } from './episodes-db.util.js';

/** The viewer's team scope (the lead list's rule: owner / admin all, manager own team, agent own leads). */
export function teamScopeOf(db: any, v: EpisodeViewer): Promise<TeamDataScope> {
  return resolveTeamDataScope(db, v.organizationId, {
    userId: v.userId,
    role: v.role,
  });
}

/** The lead, if this member may see it (same rule as the lead page). */
export async function visibleLead(db: any, v: EpisodeViewer, leadId: string) {
  if (!UUID_RE.test(String(leadId || '')))
    throw new NotFoundException('Lead not found');
  const [lead] = await db
    .select({
      id: leads.id,
      assigned: leads.assignedUserId,
      conversationId: leads.conversationId,
      name: leads.name,
    })
    .from(leads)
    .where(
      and(
        eq(leads.id, leadId),
        eq(leads.organizationId, v.organizationId),
        isNull(leads.deletedAt),
      ),
    )
    .limit(1);
  if (!lead) throw new NotFoundException('Lead not found');
  if (!canAccessAssignedUser(await teamScopeOf(db, v), lead.assigned)) {
    throw new ForbiddenException('You do not have access to this lead');
  }
  return lead as {
    id: string;
    assigned: string | null;
    conversationId: string | null;
    name: string;
  };
}
