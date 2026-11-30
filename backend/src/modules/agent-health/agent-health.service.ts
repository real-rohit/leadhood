import { Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  agentWorkTargets,
  leadActivities,
  messages,
  organizationMemberships,
  tasks,
  users,
} from '../../core/database/schema/index.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import {
  isBuildAllowed,
  versionFailReason,
} from '../../shared/mobile-app-policy.util.js';
import {
  istDate,
} from '../agent-reports/agent-reports-advanced.metrics.js';
import { resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';

export type HealthCheckStatus = 'pass' | 'fail' | 'unknown';
export type HealthOverall = 'ok' | 'warn' | 'critical';

export interface AgentHealthCheckItem {
  id: string;
  status: HealthCheckStatus;
  reason: string | null;
}

const APP_GATE_CHECK_IDS = [
  'appUpToDate',
  'permissionsOk',
  'callLogPermission',
  'batteryExempt',
  'recordingFolderSet',
  'folderReadable',
  'autoUploadOn',
  'monitorOk',
  'uploadsFlowing',
] as const;

export interface AgentHealthRow {
  userId: string;
  name: string;
  email: string;
  overall: HealthOverall;
  gateReady: boolean;
  checks: AgentHealthCheckItem[];
  meta: {
    appVersion: string | null;
    buildNumber: number | null;
    platform: string | null;
    healthReportedAt: string | null;
    folderHint: string | null;
    autoUpload: boolean | null;
    uploadsWaiting: number | null;
    uploadsFailed: number | null;
    unmatchedCount: number | null;
    lastUploadedAt: string | null;
    deviceLabel: string | null;
    liveStatus: 'active' | 'background' | 'away' | 'offline' | 'unreported';
    presenceAt: string | null;
    journalSyncedAt: string | null;
    journalRowsSent: number | null;
    journalRowsDropped: number | null;
    journalLastError: string | null;
    recordingScannedAt: string | null;
    recordingFilesSeen: number | null;
    /** Default dialer package on the phone; null on older app builds. */
    defaultDialer: string | null;
    /** Latest CRM action (message sent, lead activity, task done), 3 days. */
    lastActivityAt: string | null;
    /** Phone permissions as last reported by the app. */
    permissions: Record<string, boolean> | null;
    /** Full call-recording folder path (folderHint is shortened). */
    folder: string | null;
    /** Owner let this agent past the phone health gate. */
    skipDeviceHealthGate: boolean;
  };
}

const ACTIVE_MS = 90 * 1000;
const AWAY_MS = 30 * 60 * 1000;

function liveDeviceStatus(
  mobile: Record<string, any>,
  now: number,
): {
  deviceLabel: string | null;
  liveStatus: AgentHealthRow['meta']['liveStatus'];
  presenceAt: string | null;
} {
  const manufacturer =
    typeof mobile.deviceManufacturer === 'string'
      ? mobile.deviceManufacturer.trim()
      : '';
  const model =
    typeof mobile.deviceModel === 'string' ? mobile.deviceModel.trim() : '';
  const deviceLabel = [manufacturer, model].filter(Boolean).join(' ') || null;
  const presenceAt =
    typeof mobile.presenceAt === 'string' ? mobile.presenceAt : null;
  const at = presenceAt ? new Date(presenceAt).getTime() : NaN;
  if (!deviceLabel || Number.isNaN(at)) {
    return { deviceLabel, liveStatus: 'unreported', presenceAt };
  }
  const age = now - at;
  const foreground = mobile.appInForeground === true;
  if (foreground && age >= 0 && age < ACTIVE_MS) {
    return { deviceLabel, liveStatus: 'active', presenceAt };
  }
  if (!foreground && age >= 0 && age < ACTIVE_MS) {
    return { deviceLabel, liveStatus: 'background', presenceAt };
  }
  if (age >= 0 && age < AWAY_MS) {
    return { deviceLabel, liveStatus: 'away', presenceAt };
  }
  return { deviceLabel, liveStatus: 'offline', presenceAt };
}

const HEALTH_FRESH_MS = 48 * 60 * 60 * 1000;
const ACTIVITY_OK_DAYS = 3;
/** A recording waiting longer than this is not a slow network, it is stuck. */
const UPLOAD_STUCK_MS = 6 * 60 * 60 * 1000;

interface CaptureSnapshot {
  folderReadable: boolean | null;
  folderExists: boolean | null;
  folderBlindSpot: boolean | null;
  recentFileCount: number | null;
  uploadsWaiting: number | null;
  uploadsFailed: number | null;
  unmatchedCount: number | null;
  oldestWaitingMs: number | null;
  lastUploadedAt: string | null;
}

/** Device-measured capture state, absent on older app builds. */
function readCapture(
  mobile: Record<string, any>,
  now: number,
): CaptureSnapshot | null {
  const raw = mobile.callCapture;
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const count = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  };
  const oldest =
    typeof c.oldestWaitingAt === 'string'
      ? new Date(c.oldestWaitingAt).getTime()
      : NaN;
  const flag = (key: string): boolean | null =>
    key in c ? Boolean(c[key]) : null;
  return {
    folderReadable: flag('folderReadable'),
    folderExists: flag('folderExists'),
    folderBlindSpot: flag('folderBlindSpot'),
    recentFileCount: 'recentFileCount' in c ? count(c.recentFileCount) : null,
    uploadsWaiting: 'uploadsWaiting' in c ? count(c.uploadsWaiting) : null,
    uploadsFailed: 'uploadsFailed' in c ? count(c.uploadsFailed) : null,
    unmatchedCount: 'unmatchedCount' in c ? count(c.unmatchedCount) : null,
    oldestWaitingMs: Number.isNaN(oldest) ? null : now - oldest,
    lastUploadedAt:
      typeof c.lastUploadedAt === 'string' ? c.lastUploadedAt : null,
  };
}

function captureRaw(mobile: Record<string, any>, key: string): unknown {
  const raw = mobile.callCapture;
  if (!raw || typeof raw !== 'object') return null;
  return (raw as Record<string, unknown>)[key] ?? null;
}

function captureCount(mobile: Record<string, any>, key: string): number | null {
  const v = captureRaw(mobile, key);
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}

function truncateFolder(path: string): string {
  const t = path.trim();
  if (t.length <= 48) return t;
  return `…${t.slice(-45)}`;
}

function defaultMinBuild(): number {
  const raw = process.env.MIN_MOBILE_BUILD_NUMBER;
  const n = raw ? Number(raw) : 12;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 12;
}

@Injectable()
export class AgentHealthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly platformSettings: PlatformSettingsService,
  ) {}

  /** Latest message sent, lead activity or task completed per agent. */
  private async lastActivityByAgent(
    organizationId: string,
    agentIds: string[],
    from: Date,
  ): Promise<Map<string, Date | null>> {
    const out = new Map<string, Date | null>();
    if (agentIds.length === 0) return out;
    const bump = (id: string | null, at: Date | string | null) => {
      if (!id || !at) return;
      const d = new Date(at);
      const prev = out.get(id);
      if (!prev || d > prev) out.set(id, d);
    };
    const [acts, done, sent] = await Promise.all([
      this.db.db
        .select({ id: leadActivities.performedById, at: sql<Date>`max(${leadActivities.createdAt})` })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            gte(leadActivities.createdAt, from),
            inArray(leadActivities.performedById, agentIds),
          ),
        )
        .groupBy(leadActivities.performedById),
      this.db.db
        .select({ id: tasks.assignedToId, at: sql<Date>`max(${tasks.completedAt})` })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, organizationId),
            gte(tasks.completedAt, from),
            inArray(tasks.assignedToId, agentIds),
          ),
        )
        .groupBy(tasks.assignedToId),
      this.db.db
        .select({
          id: sql<string>`${messages.metadata}->>'sentBy'`,
          at: sql<Date>`max(${messages.createdAt})`,
        })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, organizationId),
            isNull(messages.deletedAt),
            gte(messages.createdAt, from),
            eq(messages.senderType, 'user'),
            eq(messages.isInternal, false),
            inArray(sql`${messages.metadata}->>'sentBy'`, agentIds),
          ),
        )
        .groupBy(sql`${messages.metadata}->>'sentBy'`),
    ]);
    for (const r of [...acts, ...done, ...sent]) bump(r.id, r.at);
    return out;
  }

  /** Latest call recording each agent's phone uploaded (any chat). */
  private async lastRecordingByAgent(
    organizationId: string,
    agentIds: string[],
    from: Date,
  ): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    if (agentIds.length === 0) return out;
    const rows = await this.db.db
      .select({
        id: sql<string>`${messages.metadata}->>'sentBy'`,
        at: sql<Date>`max(${messages.createdAt})`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          isNull(messages.deletedAt),
          gte(messages.createdAt, from),
          eq(messages.isInternal, true),
          sql`${messages.metadata}->>'isCallRecording' = 'true'`,
          inArray(sql`${messages.metadata}->>'sentBy'`, agentIds),
        ),
      )
      .groupBy(sql`${messages.metadata}->>'sentBy'`);
    for (const r of rows) if (r.id && r.at) out.set(r.id, new Date(r.at));
    return out;
  }

  async getOrgAgentHealth(
    organizationId: string,
    requester: { userId: string; role: string },
  ): Promise<{
    minMobileBuildNumber: number;
    allowedVersionCodes: number[];
    playStoreUrl?: string;
    generatedAt: string;
    agents: AgentHealthRow[];
  }> {
    const policy = await this.platformSettings.getMobileAppPolicy();
    const minBuild = policy.minBuildNumber || defaultMinBuild();
    const todayIst = istDate(new Date());

    const members = await this.db.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        profile: users.profile,
        role: organizationMemberships.role,
        skipDeviceHealthGate: organizationMemberships.skipDeviceHealthGate,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.role, 'agent'),
          isNull(users.deletedAt),
        ),
      );

    const teamScope = await resolveTeamDataScope(this.db.db, organizationId, {
      userId: requester.userId,
      role: requester.role,
    });
    let scoped = members;
    if (!teamScope.unrestricted) {
      const allow = new Set(teamScope.assignedUserIds);
      scoped = members.filter((m) => allow.has(m.id));
    }

    const agentIds = scoped.map((m) => m.id);

    const commits =
      agentIds.length === 0
        ? []
        : await this.db.db
            .select({
              userId: agentWorkTargets.userId,
              metric: agentWorkTargets.metric,
              committedValue: agentWorkTargets.committedValue,
            })
            .from(agentWorkTargets)
            .where(
              and(
                eq(agentWorkTargets.organizationId, organizationId),
                eq(agentWorkTargets.periodType, 'day'),
                eq(agentWorkTargets.periodStart, todayIst),
                inArray(agentWorkTargets.userId, agentIds),
                inArray(agentWorkTargets.metric, [
                  'calls',
                  'tasks_completed',
                ]),
              ),
            );

    const commitMap = new Map<string, { calls: number; tasks: number }>();
    for (const id of agentIds) {
      commitMap.set(id, { calls: 0, tasks: 0 });
    }
    for (const row of commits) {
      const cur = commitMap.get(row.userId) || { calls: 0, tasks: 0 };
      if (row.metric === 'calls') cur.calls = row.committedValue ?? 0;
      if (row.metric === 'tasks_completed') cur.tasks = row.committedValue ?? 0;
      commitMap.set(row.userId, cur);
    }

    const activityFrom = new Date(
      Date.now() - ACTIVITY_OK_DAYS * 24 * 60 * 60 * 1000,
    );
    // Three indexed max() lookups. The full Agent Reports summary was built
    // here before just for this, and took over a minute on every poll.
    let lastActivity = new Map<string, Date | null>();
    try {
      lastActivity = await this.lastActivityByAgent(
        organizationId,
        agentIds,
        activityFrom,
      );
    } catch {
      lastActivity = new Map();
    }
    // Phones never report this; the recording notes they created are the truth.
    let lastRecording = new Map<string, Date>();
    try {
      lastRecording = await this.lastRecordingByAgent(
        organizationId,
        agentIds,
        new Date(Date.now() - 14 * 24 * 60 * 60 * 1000),
      );
    } catch {
      lastRecording = new Map();
    }

    const now = Date.now();
    const agents: AgentHealthRow[] = scoped.map((m) => {
      const mobile =
        m.profile &&
        typeof m.profile === 'object' &&
        (m.profile as any).mobileAppSettings &&
        typeof (m.profile as any).mobileAppSettings === 'object'
          ? ((m.profile as any).mobileAppSettings as Record<string, any>)
          : {};

      const folder = String(mobile.callRecordingFolder || '').trim();
      const autoUpload =
        mobile.autoUploadCallRecordings === undefined
          ? null
          : Boolean(mobile.autoUploadCallRecordings);
      const perms =
        mobile.permissions && typeof mobile.permissions === 'object'
          ? (mobile.permissions as Record<string, unknown>)
          : null;
      const buildNumber =
        mobile.buildNumber !== undefined && mobile.buildNumber !== null
          ? Number(mobile.buildNumber)
          : null;
      const healthReportedAt =
        typeof mobile.healthReportedAt === 'string'
          ? mobile.healthReportedAt
          : null;
      const healthAgeMs = healthReportedAt
        ? now - new Date(healthReportedAt).getTime()
        : null;
      const capture = readCapture(mobile, now);

      const checks: AgentHealthCheckItem[] = [];

      // recording folder
      if (!folder) {
        checks.push({
          id: 'recordingFolderSet',
          status: 'fail',
          reason: 'Call recordings folder not set',
        });
      } else {
        checks.push({
          id: 'recordingFolderSet',
          status: 'pass',
          reason: null,
        });
      }

      // auto upload
      if (autoUpload === null) {
        checks.push({
          id: 'autoUploadOn',
          status: 'unknown',
          reason: 'Auto-upload preference not reported',
        });
      } else if (!autoUpload) {
        checks.push({
          id: 'autoUploadOn',
          status: 'fail',
          reason: 'Auto-upload call recordings off',
        });
      } else {
        checks.push({ id: 'autoUploadOn', status: 'pass', reason: null });
      }

      // permissions
      if (!perms) {
        checks.push({
          id: 'permissionsOk',
          status: 'unknown',
          reason: 'Permissions not reported (update app / open app)',
        });
      } else {
        const missing: string[] = [];
        if (!perms.phone) missing.push('phone');
        if (!perms.audio) missing.push('audio');
        if (!perms.notifications) missing.push('notifications');
        if (missing.length) {
          checks.push({
            id: 'permissionsOk',
            status: 'fail',
            reason: `Missing ${missing.join('/')} permission`,
          });
        } else {
          checks.push({ id: 'permissionsOk', status: 'pass', reason: null });
        }
      }

      // monitor
      if (autoUpload === true) {
        const running = Boolean(mobile.callMonitorRunning);
        const enabled = Boolean(mobile.callMonitorEnabled);
        if (!perms) {
          checks.push({
            id: 'monitorOk',
            status: 'unknown',
            reason: 'Monitor status not reported',
          });
        } else if (!enabled && !running) {
          checks.push({
            id: 'monitorOk',
            status: 'fail',
            reason: 'Call monitor not running',
          });
        } else {
          checks.push({ id: 'monitorOk', status: 'pass', reason: null });
        }
      } else {
        checks.push({
          id: 'monitorOk',
          status: autoUpload === false ? 'pass' : 'unknown',
          reason:
            autoUpload === false
              ? null
              : 'Monitor check skipped until auto-upload known',
        });
      }

      // health fresh
      if (healthAgeMs === null || Number.isNaN(healthAgeMs)) {
        checks.push({
          id: 'healthFresh',
          status: 'fail',
          reason: 'App has not reported health recently',
        });
      } else if (healthAgeMs > HEALTH_FRESH_MS) {
        checks.push({
          id: 'healthFresh',
          status: 'fail',
          reason: 'App has not reported health recently',
        });
      } else {
        checks.push({ id: 'healthFresh', status: 'pass', reason: null });
      }

      // app version
      if (buildNumber === null || !Number.isFinite(buildNumber)) {
        checks.push({
          id: 'appUpToDate',
          status: 'unknown',
          reason: 'App version not reported',
        });
      } else if (!isBuildAllowed(buildNumber, policy)) {
        checks.push({
          id: 'appUpToDate',
          status: 'fail',
          reason: versionFailReason(buildNumber, policy),
        });
      } else {
        checks.push({ id: 'appUpToDate', status: 'pass', reason: null });
      }

      // call log permission — without it the phone log spine sees nothing
      if (!perms) {
        checks.push({
          id: 'callLogPermission',
          status: 'unknown',
          reason: 'Call log permission not reported',
        });
      } else if (perms.callLog === undefined) {
        checks.push({
          id: 'callLogPermission',
          status: 'unknown',
          reason: 'Update the app to report call log access',
        });
      } else if (!perms.callLog) {
        checks.push({
          id: 'callLogPermission',
          status: 'fail',
          reason: 'Call log access denied — dialed calls cannot be counted',
        });
      } else {
        checks.push({ id: 'callLogPermission', status: 'pass', reason: null });
      }

      // battery optimisation — Doze/OEM killing is the usual cause of gaps
      if (!perms || perms.batteryExempt === undefined) {
        checks.push({
          id: 'batteryExempt',
          status: 'unknown',
          reason: 'Battery optimisation state not reported',
        });
      } else if (!perms.batteryExempt) {
        checks.push({
          id: 'batteryExempt',
          status: 'fail',
          reason: 'Battery optimisation on — the phone can kill the monitor',
        });
      } else {
        checks.push({ id: 'batteryExempt', status: 'pass', reason: null });
      }

      // folder actually readable on the device, not just configured
      if (!capture || capture.folderReadable == null) {
        checks.push({
          id: 'folderReadable',
          status: 'unknown',
          reason: 'Update the app to report folder health',
        });
      } else if (capture.folderExists === false) {
        checks.push({
          id: 'folderReadable',
          status: 'fail',
          reason: 'Recordings folder does not exist on the phone',
        });
      } else if (capture.folderBlindSpot || capture.folderReadable === false) {
        checks.push({
          id: 'folderReadable',
          status: 'fail',
          reason:
            'Recordings folder cannot be read on the device',
        });
      } else if (capture.folderReadable === true) {
        checks.push({ id: 'folderReadable', status: 'pass', reason: null });
      } else {
        checks.push({
          id: 'folderReadable',
          status: 'unknown',
          reason: 'Folder health not reported',
        });
      }

      // Phone can produce a readable recording at all (not Google Phone).
      // Older builds do not report it — skip rather than mark everyone unknown.
      const recordingSupported = captureRaw(mobile, 'recordingSupported');
      if (recordingSupported === false) {
        checks.push({
          id: 'recordingSupported',
          status: 'fail',
          reason:
            'Phone uses Google Phone as dialer — it keeps call recordings private, so none can be uploaded',
        });
      } else if (recordingSupported === true) {
        checks.push({ id: 'recordingSupported', status: 'pass', reason: null });
      }

      // upload backlog
      if (!capture || capture.uploadsFailed == null) {
        checks.push({
          id: 'uploadsFlowing',
          status: 'unknown',
          reason: 'Upload queue not reported',
        });
      } else if (capture.uploadsFailed > 0) {
        checks.push({
          id: 'uploadsFlowing',
          status: 'fail',
          reason: `${capture.uploadsFailed} recording(s) gave up uploading`,
        });
      } else if (
        capture.oldestWaitingMs !== null &&
        capture.oldestWaitingMs > UPLOAD_STUCK_MS
      ) {
        checks.push({
          id: 'uploadsFlowing',
          status: 'fail',
          reason: `${capture.uploadsWaiting ?? 0} recording(s) stuck over ${Math.round(
            UPLOAD_STUCK_MS / (60 * 60 * 1000),
          )}h`,
        });
      } else {
        checks.push({ id: 'uploadsFlowing', status: 'pass', reason: null });
      }

      // daily commits
      const commit = commitMap.get(m.id) || { calls: 0, tasks: 0 };
      checks.push(
        commit.calls > 0
          ? { id: 'dailyCommitCalls', status: 'pass', reason: null }
          : {
              id: 'dailyCommitCalls',
              status: 'fail',
              reason: "Has not committed today's call target",
            },
      );
      checks.push(
        commit.tasks > 0
          ? { id: 'dailyCommitTasks', status: 'pass', reason: null }
          : {
              id: 'dailyCommitTasks',
              status: 'fail',
              reason: "Has not committed today's task target",
            },
      );

      // activity
      const la = lastActivity.get(m.id);
      if (!la) {
        checks.push({
          id: 'activityOk',
          status: 'fail',
          reason: `No activity in Leadhood for ${ACTIVITY_OK_DAYS} days`,
        });
      } else {
        checks.push({ id: 'activityOk', status: 'pass', reason: null });
      }

      const fails = checks.filter((c) => c.status === 'fail');
      const unknowns = checks.filter((c) => c.status === 'unknown');
      let overall: HealthOverall = 'ok';
      const criticalIds = new Set([
        'recordingFolderSet',
        'permissionsOk',
        'appUpToDate',
        'monitorOk',
        // A blind folder or denied call log loses calls outright.
        'folderReadable',
        'callLogPermission',
      ]);
      if (fails.some((f) => criticalIds.has(f.id))) {
        overall = 'critical';
      } else if (fails.length > 0) {
        overall = 'warn';
      } else if (unknowns.length > 0) {
        overall = 'warn';
      }

      const gateReady = APP_GATE_CHECK_IDS.every((id) =>
        checks.some((c) => c.id === id && c.status === 'pass'),
      );

      return {
        userId: m.id,
        name: m.name || m.email,
        email: m.email,
        overall,
        gateReady,
        checks,
        meta: {
          appVersion:
            typeof mobile.appVersion === 'string' ? mobile.appVersion : null,
          buildNumber:
            buildNumber !== null && Number.isFinite(buildNumber)
              ? buildNumber
              : null,
          platform:
            typeof mobile.platform === 'string' ? mobile.platform : null,
          healthReportedAt,
          folderHint: folder ? truncateFolder(folder) : null,
          autoUpload,
          uploadsWaiting: capture?.uploadsWaiting ?? null,
          uploadsFailed: capture?.uploadsFailed ?? null,
          unmatchedCount: capture?.unmatchedCount ?? null,
          lastUploadedAt:
            lastRecording.get(m.id)?.toISOString() ??
            capture?.lastUploadedAt ??
            null,
          ...liveDeviceStatus(mobile, now),
          journalSyncedAt:
            typeof captureRaw(mobile, 'journalSyncedAt') === 'string'
              ? (captureRaw(mobile, 'journalSyncedAt') as string)
              : null,
          journalRowsSent: captureCount(mobile, 'journalRowsSent'),
          journalRowsDropped: captureCount(mobile, 'journalRowsDropped'),
          journalLastError:
            typeof captureRaw(mobile, 'journalLastError') === 'string'
              ? (captureRaw(mobile, 'journalLastError') as string)
              : null,
          recordingScannedAt:
            typeof captureRaw(mobile, 'recordingScannedAt') === 'string'
              ? (captureRaw(mobile, 'recordingScannedAt') as string)
              : null,
          recordingFilesSeen: captureCount(mobile, 'recordingFilesSeen'),
          defaultDialer:
            typeof captureRaw(mobile, 'defaultDialer') === 'string'
              ? (captureRaw(mobile, 'defaultDialer') as string)
              : null,
          lastActivityAt: la ? la.toISOString() : null,
          permissions: perms
            ? Object.fromEntries(
                Object.entries(perms).map(([k, v]) => [k, v === true]),
              )
            : null,
          folder: folder || null,
          skipDeviceHealthGate: m.skipDeviceHealthGate === true,
        },
      };
    });

    agents.sort((a, b) => {
      const rank = { critical: 0, warn: 1, ok: 2 };
      const d = rank[a.overall] - rank[b.overall];
      if (d !== 0) return d;
      return a.name.localeCompare(b.name);
    });

    return {
      minMobileBuildNumber: minBuild,
      allowedVersionCodes: policy.allowedVersionCodes,
      playStoreUrl: policy.playStoreUrl,
      generatedAt: new Date().toISOString(),
      agents,
    };
  }
}
