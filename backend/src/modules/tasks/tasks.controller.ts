import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { EscalationTaskService } from './escalation-task.service.js';
import { TaskAgentBriefService } from './task-agent-brief.service.js';
import {
  PersonalTaskRemindersService,
  type PersonalReminderInput,
} from './personal-task-reminders.service.js';
import type { TaskRecurrenceRule } from './task-recurrence.util.js';
import type { ResolvedTasksPage } from '../../shared/policies/member-app-config.js';
import { TasksViewAsService } from './tasks-view-as.service.js';

type TasksUser = {
  id: string;
  organizationId: string;
  role: string;
  tasksPage?: ResolvedTasksPage;
};

/**
 * The member's Tasks page settings on top of the request: own-scope members
 * always get their own tasks, and only the kinds on their page.
 */
function tasksPolicy(user: TasksUser, q: { mine?: string; tab?: string; team?: string }) {
  const page = user.tasksPage;
  const kinds = page?.kindsChosen ? page.kinds : undefined;
  const tab = q.tab && kinds && q.tab !== 'all' && !kinds.includes(q.tab === 'office' ? 'delegation' : q.tab)
    ? 'all'
    : q.tab;
  return {
    // team=true: a supervisor / PC with an "own" page opens their teams' Operations
    // work (the server scope still limits it to what their team roles allow).
    mine:
      q.mine === 'true' ||
      (page?.scope === 'own' && !(q.team === 'true' && q.tab !== 'agent')),
    tab,
    kinds,
  };
}

@Controller('tasks')
@UseGuards(JwtAuthGuard)
export class TasksController {
  constructor(
    private readonly escalationTasks: EscalationTaskService,
    private readonly personalReminders: PersonalTaskRemindersService,
    private readonly briefs: TaskAgentBriefService,
    private readonly viewAs: TasksViewAsService,
  ) {}

  /**
   * The user a Tasks read runs as: the caller, or with asUserId the member they are viewing
   * (their role, their Tasks page settings) — allowed for an owner / admin / manager or a team
   * role over that member.
   */
  private async userFor(user: TasksUser, asUserId?: string): Promise<TasksUser> {
    if (!asUserId || asUserId === user.id) return user;
    const viewed = await this.viewAs.member(user.organizationId, user, asUserId);
    return {
      id: viewed.user.id,
      organizationId: user.organizationId,
      role: viewed.user.role,
      tasksPage: viewed.tasks,
    };
  }

  /** "Viewing as": that member's Tasks page settings and card parts, and whether the caller may do their work. */
  @Get('view-as/:userId')
  viewAsMember(@Req() req: { user: TasksUser }, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.viewAs.member(req.user.organizationId, req.user, userId);
  }

  /** Rewrite the briefs (Customer said / Do this) of all open tasks in the org's brief language. */
  @Post('briefs/regenerate')
  regenerateBriefs(
    @Req() req: { user: { organizationId: string; role: string } },
  ) {
    if (!['owner', 'admin', 'super_admin'].includes(req.user.role)) {
      throw new ForbiddenException('Only owners and admins can rewrite task briefs');
    }
    return this.briefs.startRegenerateOpenBriefs(req.user.organizationId);
  }

  /** Progress of the brief rewrite: idle | running {done,total} | done. */
  @Get('briefs/regenerate')
  regenerateBriefsStatus(@Req() req: { user: { organizationId: string } }) {
    return this.briefs.regenerateStatus(req.user.organizationId);
  }

  /** Team powers of the caller (members other than self per switch), for the Tasks page. */
  @Get('team-powers')
  teamPowers(@Req() req: { user: TasksUser }) {
    return this.escalationTasks.teamPowersSummary(req.user.organizationId, req.user.id);
  }

  @Get('personal')
  listPersonal(@Req() req: { user: { id: string; organizationId: string } }) {
    return this.personalReminders.list(req.user.organizationId, req.user.id);
  }
  @Post('personal')
  createPersonal(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Body() body: PersonalReminderInput,
  ) {
    return this.personalReminders.create(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body,
    );
  }
  @Delete('personal/:id')
  deletePersonal(
    @Req() req: { user: { id: string; organizationId: string } },
    @Param('id') id: string,
  ) {
    return this.personalReminders.remove(
      req.user.organizationId,
      req.user.id,
      id,
    );
  }

  @Get('summary')
  getSummary(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Query('type') type?: string,
    @Query('assignedToId') assignedToId?: string,
    @Query('priority') priority?: string,
    @Query('escalationCategory') escalationCategory?: string,
    @Query('leadSegmentId') leadSegmentId?: string,
    @Query('originInstanceId') originInstanceId?: string,
    @Query('whatsappInstanceId') whatsappInstanceId?: string,
    @Query('channel') channel?: string,
    @Query('phoneCountryCode') phoneCountryCode?: string,
    @Query('area') area?: string,
    @Query('leadSource') leadSource?: string,
  ) {
    return this.escalationTasks.getSummary(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      type,
      {
        assignedToId,
        priority,
        escalationCategory,
        leadSegmentId,
        originInstanceId,
        whatsappInstanceId,
        channel,
        phoneCountryCode,
        leadSource,
        area,
      },
    );
  }

  /** Counts per option for every Tasks filter (each group ignores its own selection). */
  @Get('facets')
  async getFacets(
    @Req() req: { user: TasksUser },
    @Query() q: Record<string, string | undefined>,
  ) {
    const user = await this.userFor(req.user, q.asUserId);
    const policy = tasksPolicy(user, q);
    return this.escalationTasks.getTaskFacets(
      user.organizationId,
      user.id,
      user.role,
      {
        tab: policy.tab,
        kinds: policy.kinds,
        workGroupId: q.workGroupId,
        step: q.step,
        chainId: q.chainId,
        stepId: q.stepId,
        itemQuery: q.itemQuery,
        late: q.late,
        kind: q.kind,
        segment: q.segment,
        mine: policy.mine,
        category: q.category,
        assignedToId: q.assignedToId,
        priority: q.priority,
        escalationCategory: q.escalationCategory,
        leadSegmentId: q.leadSegmentId,
        originInstanceId: q.originInstanceId,
        whatsappInstanceId: q.whatsappInstanceId,
        channel: q.channel,
        phoneCountryCode: q.phoneCountryCode,
        leadSource: q.leadSource,
        leadFilter: q.leadFilter,
        campaignId: q.campaignId,
        groupBy: q.groupBy,
      },
    );
  }

  /** Mobile tasks board counts — same filters as the list (tab, kind, segment, CSV filters). */
  @Get('board')
  async getBoard(
    @Req() req: { user: TasksUser },
    @Query() q: Record<string, string | undefined>,
  ) {
    const user = await this.userFor(req.user, q.asUserId);
    const policy = tasksPolicy(user, q);
    return this.escalationTasks.getBoard(
      user.organizationId,
      user.id,
      user.role,
      {
        tab: policy.tab,
        kinds: policy.kinds,
        workGroupId: q.workGroupId,
        step: q.step,
        chainId: q.chainId,
        stepId: q.stepId,
        itemQuery: q.itemQuery,
        late: q.late,
        kind: q.kind,
        segment: q.segment,
        mine: policy.mine,
        assignedToId: q.assignedToId,
        priority: q.priority,
        escalationCategory: q.escalationCategory,
        leadSegmentId: q.leadSegmentId,
        originInstanceId: q.originInstanceId,
        whatsappInstanceId: q.whatsappInstanceId,
        channel: q.channel,
        phoneCountryCode: q.phoneCountryCode,
        leadSource: q.leadSource,
        leadFilter: q.leadFilter,
        category: q.category,
        campaignId: q.campaignId,
      },
    );
  }

  @Get('categories')
  getCategories(@Req() req: { user: { organizationId: string } }) {
    return this.escalationTasks.getTaskCategories(req.user.organizationId);
  }

  @Put('categories')
  async updateCategories(
    @Req() req: { user: { organizationId: string; role: string } },
    @Body() body: { categories?: string[] },
  ) {
    if (!['owner', 'admin', 'manager'].includes(req.user.role)) {
      throw new ForbiddenException('Only managers can edit task categories');
    }
    return this.escalationTasks.updateTaskCategories(
      req.user.organizationId,
      body?.categories || [],
    );
  }

  @Get()
  async list(
    @Req() req: { user: TasksUser },
    @Query('status') status?: string,
    @Query('segment') segment?: string,
    @Query('mine') mine?: string,
    @Query('type') type?: string,
    @Query('category') category?: string,
    @Query('assignedToId') assignedToId?: string,
    @Query('priority') priority?: string,
    @Query('escalationCategory') escalationCategory?: string,
    @Query('leadSegmentId') leadSegmentId?: string,
    @Query('originInstanceId') originInstanceId?: string,
    @Query('whatsappInstanceId') whatsappInstanceId?: string,
    @Query('channel') channel?: string,
    @Query('phoneCountryCode') phoneCountryCode?: string,
    @Query('area') area?: string,
    @Query('leadSource') leadSource?: string,
    @Query('tab') tab?: string,
    @Query('kind') kind?: string,
    @Query('leadFilter') leadFilter?: string,
    @Query('workGroupId') workGroupId?: string,
    @Query('step') step?: string,
    @Query('campaignId') campaignId?: string,
    @Query('chainId') chainId?: string,
    @Query('stepId') stepId?: string,
    @Query('itemQuery') itemQuery?: string,
    @Query('late') late?: string,
    @Query('sort') sort?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('asUserId') asUserId?: string,
  ) {
    const user = await this.userFor(req.user, asUserId);
    const policy = tasksPolicy(user, { mine, tab });
    return this.escalationTasks.listTasks(user.organizationId, {
      status,
      segment,
      mine: policy.mine,
      kinds: policy.kinds,
      workGroupId,
      step,
      userId: user.id,
      role: user.role,
      type,
      category,
      assignedToId,
      priority,
      escalationCategory,
      leadSegmentId,
      originInstanceId,
      whatsappInstanceId,
      channel,
      phoneCountryCode,
      area,
      leadSource,
      tab: policy.tab,
      kind,
      leadFilter,
      campaignId,
      chainId,
      stepId,
      itemQuery,
      late,
      sort,
      limit,
      offset,
    });
  }

  /** Create an Office task (one-time or recurring). Owner/admin/manager only. */
  @Post()
  async create(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Body()
    body: {
      title: string;
      description?: string;
      assignedToId: string;
      leadId?: string | null;
      conversationId?: string | null;
      dueAt: string;
      priority?: 'low' | 'medium' | 'high' | 'urgent';
      category?: string | null;
      recurrenceRule?: TaskRecurrenceRule | null;
    },
  ) {
    if (!['owner', 'admin', 'manager'].includes(req.user.role)) {
      throw new ForbiddenException(
        'Only owners/admins/managers can create Office tasks',
      );
    }
    if (!body?.title?.trim() || !body?.assignedToId || !body?.dueAt) {
      throw new BadRequestException(
        'title, assignedToId, and dueAt are required',
      );
    }
    return this.escalationTasks.createWorkplaceTask(
      req.user.organizationId,
      req.user.id,
      body,
    );
  }

  @Post(':id/complete')
  async complete(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Param('id') id: string,
    @Body()
    body: {
      remark?: string;
      force?: boolean;
      proof?: { files?: unknown; number?: unknown };
    },
  ) {
    return this.escalationTasks.completeTaskById(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      {
        remark: body?.remark,
        force: body?.force,
        proof: body?.proof
          ? { files: body.proof.files, number: body.proof.number, via: 'app' }
          : undefined,
      },
    );
  }

  /** Edit an open task (managers). */
  @Patch(':id')
  async update(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Param('id') id: string,
    @Body()
    body: {
      title?: string;
      description?: string | null;
      dueAt?: string;
      priority?: string;
      assignedToId?: string;
      category?: string | null;
    },
  ) {
    return this.escalationTasks.updateTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      { ...(body || {}), via: 'ui' },
    );
  }

  @Patch(':id/remarks')
  async updateRemarks(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Param('id') id: string,
    @Body() body: { remarks?: string },
  ) {
    if (typeof body?.remarks !== 'string') {
      throw new BadRequestException('remarks is required');
    }
    return this.escalationTasks.updateTaskRemarks(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body.remarks,
    );
  }
}
