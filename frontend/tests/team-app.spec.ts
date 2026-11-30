import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Team app (/dashboard/team), API mocked. Needs `next dev` on E2E_WEB_URL (http://localhost:3000):
 *   npx playwright test tests/team-app.spec.ts --trace off
 * People: one row per agent with target bars + phone setup, "Issues only" filter, row → agent page.
 * Calls: totals, one list with phone + WhatsApp group recordings and their source. Old URLs redirect.
 */
const nativeImport = new Function('url', 'return import(url)') as (
  url: string,
) => Promise<{ installMocks: (page: Page, opts?: { desktop?: boolean }) => Promise<void> }>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'desktop-os', 'fixtures.mjs')).href);

test.use({
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});

const now = new Date().toISOString();
const A = 'agent-a';
const B = 'agent-b';

const metrics = (agentId: string, agentName: string, extra: Record<string, unknown> = {}) => ({
  agentId,
  agentName,
  role: 'agent',
  messagesSentCount: 12,
  messagesReceivedCount: 30,
  messageLeadsCount: 9,
  remindersCount: 0,
  reminderLeadsCount: 0,
  customerTouchesCount: 20,
  leadsInteractedCount: 9,
  updatesCount: 1,
  personalReplyLoggedCount: 0,
  personalReplyNoteCount: 0,
  personalReplyNoNoteCount: 0,
  repliedInInboxCount: 3,
  guideAndResumeCount: 0,
  aiResumedCount: 0,
  tasksAssignedCount: 10,
  tasksCompletedCount: 6,
  tasksHumanCompletedCount: 6,
  tasksAutoClosedCount: 0,
  tasksQueueClosedCount: 0,
  tasksOpenCount: 4,
  tasksOverdueOpenCount: 2,
  tasksCompletedLateCount: 1,
  avgTaskResponseMinutes: 25,
  lastActivityAt: now,
  taskCompletionRate: 60,
  slaBreachRate: 10,
  avgFirstResponseMinutes: 14,
  aiResumeRate: null,
  personalAckWithoutFollowUpCount: 0,
  reassignmentCount: 0,
  staleTasksOpenCount: 0,
  escalationsAssignedCount: 2,
  escalationsCompletedCount: 1,
  escalationsPendingCount: 1,
  channelTouches: { whatsapp: 20, instagram: 0, messenger: 0, other: 0 },
  tasksByType: {},
  peakHours: Array(24).fill(1),
  activityByDay: {},
  ...extra,
});

const summary = {
  range: { from: now, to: now },
  totals: { ...metrics('all', 'All'), agentId: undefined },
  agents: [metrics(A, 'Asha Patel'), metrics(B, 'Bharat Singh', { tasksOverdueOpenCount: 0 })],
};

const health = {
  minMobileBuildNumber: 40,
  allowedVersionCodes: [41],
  generatedAt: now,
  agents: [
    {
      userId: A,
      name: 'Asha Patel',
      email: 'asha@example.com',
      overall: 'ok',
      gateReady: true,
      checks: [{ id: 'recordingSupported', status: 'pass', reason: null }],
      meta: { appVersion: '2.4.0', buildNumber: 41, liveStatus: 'active', deviceLabel: 'Samsung A54', defaultDialer: 'com.samsung.android.dialer' },
    },
    {
      userId: B,
      name: 'Bharat Singh',
      email: 'bharat@example.com',
      overall: 'critical',
      gateReady: false,
      checks: [{ id: 'recordingSupported', status: 'fail', reason: 'Google Phone cannot record calls' }],
      meta: { appVersion: '2.3.1', buildNumber: 38, liveStatus: 'background', deviceLabel: 'Pixel 7', defaultDialer: 'com.google.android.dialer' },
    },
  ],
};

const targets = {
  periodType: 'day',
  periodStart: now.slice(0, 10),
  range: { from: now, to: now },
  metrics: ['calls', 'tasks_completed'],
  agents: [
    {
      userId: A,
      userName: 'Asha Patel',
      metrics: [
        { metric: 'calls', committed: 0, assigned: 40, target: 40, actual: 30, percent: 75 },
        { metric: 'tasks_completed', committed: 0, assigned: 10, target: 10, actual: 6, percent: 60 },
      ],
    },
  ],
};

const activityAgent = (agentId: string, agentName: string, calls: number) => ({
  agentId,
  agentName,
  role: 'agent',
  callsCount: calls,
  uniqueCallLeadsCount: Math.round(calls / 2),
  crmCallsCount: calls,
  crmIncomingCallsCount: 0,
  crmOutgoingCallsCount: calls,
  nonCrmCallsCount: 0,
  nonCrmIncomingCallsCount: 0,
  nonCrmOutgoingCallsCount: 0,
  tasksCompletedCount: 6,
  uniqueTaskLeadsCount: 5,
  stageChangesCount: 0,
  uniqueStageChangeLeadsCount: 0,
  leadTypeChangesCount: 0,
  uniqueLeadTypeChangeLeadsCount: 0,
  tagChangesCount: 0,
  uniqueTagLeadsCount: 0,
  notesAddedCount: 0,
  uniqueNoteLeadsCount: 0,
  messagesCount: 12,
  uniqueMessageLeadsCount: 9,
});

const activity = {
  range: { from: now, to: now },
  granularity: 'hourly',
  autoGranularity: 'hourly',
  totals: {
    ...activityAgent('all', 'All', 38),
    targets: {
      periodType: 'day',
      periodStart: now.slice(0, 10),
      calls: { committed: 0, assigned: 40, target: 40, actual: 38 },
      tasksCompleted: { committed: 0, assigned: 10, target: 10, actual: 6 },
    },
  },
  agents: [activityAgent(A, 'Asha Patel', 30), activityAgent(B, 'Bharat Singh', 8)],
  heatmap: [],
};

const call = (id: string, agentId: string, agentName: string, noteId: string | null) => ({
  id,
  activityId: `act-${id}`,
  noteId,
  leadId: `lead-${id}`,
  leadName: `Lead ${id}`,
  leadPhone: '9800000000',
  agentId,
  agentName,
  description: 'Call',
  createdAt: now,
  calledAt: now,
  startedAt: now,
  endedAt: now,
  durationSeconds: 95,
  conversationId: null,
  fileName: noteId ? 'rec.m4a' : null,
  mediaUrl: null,
  storageKey: noteId ? `rec/${noteId}.m4a` : null,
  mediaType: null,
  summary: null,
  transcript: null,
  hasRecording: !!noteId,
  callDirection: 'outgoing',
  phone: '9800000000',
  isCrm: true,
  isConnected: true,
});

const calls = [call('c1', A, 'Asha Patel', 'note-1'), call('c2', A, 'Asha Patel', 'note-2'), call('c3', B, 'Bharat Singh', null)];

const callsSummary = {
  range: { from: now, to: now },
  totals: {
    callsCount: 3,
    recordingsCount: 2,
    agentsWithCalls: 2,
    totalDurationSeconds: 285,
    timedCallsCount: 3,
    avgDurationSeconds: 95,
    connectedCallsCount: 3,
    incomingCallsCount: 0,
    outgoingCallsCount: 3,
  },
  agents: [
    { agentId: A, agentName: 'Asha Patel', callsCount: 2, recordingsCount: 2, totalDurationSeconds: 190, avgDurationSeconds: 95, timedCallsCount: 2 },
    { agentId: B, agentName: 'Bharat Singh', callsCount: 1, recordingsCount: 0, totalDurationSeconds: 95, avgDurationSeconds: 95, timedCallsCount: 1 },
  ],
  peakHours: Array(24).fill(0),
  byDay: [],
};

const rec = (id: string, source: 'phone' | 'whatsapp_group', agentId: string, agentName: string, groupStatus: string | null) => ({
  id,
  source,
  at: now,
  agentKey: `user:${agentId}`,
  agentName,
  customerName: `Customer ${id}`,
  customerPhone: '9811111111',
  durationSeconds: 60,
  transcript: 'Customer asked for the Makrana white rate.',
  storageKey: `rec/${id}.m4a`,
  fileName: 'rec.m4a',
  leadId: null,
  conversationId: null,
  submissionId: null,
  formId: null,
  groupName: groupStatus ? 'Sales team' : null,
  groupStatus,
  groupError: null,
});

const recordings = {
  range: { from: '', to: '', timeZone: 'Asia/Kolkata' },
  totals: { recordings: 3, phone: 1, whatsappGroup: 2, fromGroup: 2, groupAttached: 1, groupOnly: 1, groupPending: 0, groupDuplicates: 1, talkSeconds: 180, withTranscript: 3, agents: 2 },
  byAgent: [{ agentKey: `user:${A}`, agentName: 'Asha Patel', recordings: 3, phone: 1, whatsappGroup: 2, fromGroup: 2, groupPending: 0, groupDuplicates: 1, talkSeconds: 180, lastAt: now }],
  byDay: [],
  agents: [{ key: `user:${A}`, name: 'Asha Patel' }],
  items: [
    rec('phone:note-1', 'phone', A, 'Asha Patel', null),
    // The phone logged call c2 but missed its audio; the WhatsApp group filled it in → "Both".
    rec('phone:note-2', 'whatsapp_group', A, 'Asha Patel', 'attached'),
    // Posted in the group, no such call on the phone → listed on its own.
    rec('group:g-9', 'whatsapp_group', A, 'Asha Patel', 'saved'),
  ],
  pagination: { page: 1, limit: 200, total: 3 },
};

async function mockTeamApis(page: Page, opts: { desktop?: boolean } = {}) {
  const { installMocks } = await loadMocks();
  await installMocks(page, { desktop: opts.desktop ?? false });
  // Registered after installMocks, so these answer first.
  await page.route(/localhost:4000\/api\/(agent-reports|agent-health|work-targets|team|call-report)/, async (route: Route) => {
    const url = new URL(route.request().url());
    const p = url.pathname.replace(/^.*?\/api/, '');
    const json =
      p === '/agent-reports/summary'
        ? summary
        : p === '/agent-reports/activity'
          ? activity
          : p === '/agent-reports/calls/summary'
            ? callsSummary
            : p === '/agent-reports/calls'
              ? { range: { from: now, to: now }, pagination: { page: 1, limit: 100, total: calls.length }, items: calls }
              : p === '/agent-reports/leads/assignments'
                ? { timezone: 'Asia/Kolkata', from: now, to: now, totals: { newlyAssigned: 0, unassignedCreated: 0, reassigned: 0 }, byDate: [], agents: [] }
                : p === '/agent-health'
                  ? health
                  : p === '/work-targets/progress'
                    ? targets
                    : p === '/team'
                      ? [
                          { id: A, email: 'asha@example.com', name: 'Asha Patel', role: 'agent', status: 'active', createdAt: now },
                          { id: B, email: 'bharat@example.com', name: 'Bharat Singh', role: 'agent', status: 'active', createdAt: now },
                        ]
                      : p === '/call-report/recordings'
                        ? recordings
                        : p.startsWith('/agent-reports/') && p.endsWith('/logs')
                          ? { agent: { id: A, name: 'Asha Patel' }, pagination: { page: 1, limit: 15, total: 0 }, eventCounts: { all: 0 }, items: [] }
                          : [];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
  });
}

test('People: one row per agent with target bars, phone setup and the issues filter', async ({ page }) => {
  test.setTimeout(300_000);
  await mockTeamApis(page);
  await page.goto('/dashboard/team?tab=people', { waitUntil: 'domcontentloaded', timeout: 240_000 });
  const table = page.getByTestId('people-table');
  await expect(table).toBeVisible({ timeout: 240_000 });
  await expect(page.getByTestId(`people-row-${A}`)).toContainText('Asha Patel');
  await expect(page.getByTestId(`people-row-${B}`)).toContainText('Bharat Singh');
  // Calls vs target as a bar (30 / 40), phone setup from Agent Health.
  await expect(page.getByTestId(`calls-${A}`)).toContainText('30');
  await expect(page.getByTestId(`calls-${A}`)).toContainText('40');
  await expect(page.getByTestId(`people-row-${B}`)).toContainText('App locked');
  await expect(page.getByTestId(`people-row-${B}`)).toContainText('Cannot record calls');

  await page.getByTestId('issues-toggle').getByText(/Issues only/).click();
  await expect(page).toHaveURL(/issues=1/);
  await expect(page.getByTestId(`people-row-${A}`)).toHaveCount(0);
  await expect(page.getByTestId(`people-row-${B}`)).toBeVisible();

  await page.getByTestId(`people-row-${B}`).click();
  await expect(page).toHaveURL(new RegExp(`/dashboard/team/${B}\\?view=performance`));
  await expect(page.getByTestId('agent-phone-setup')).toContainText('Google Phone cannot record calls');
});

test('Calls: totals and one list with phone and WhatsApp group recordings', async ({ page }) => {
  test.setTimeout(300_000);
  await mockTeamApis(page);
  await page.goto('/dashboard/team?tab=calls', { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await expect(page.getByTestId('recording-totals')).toBeVisible({ timeout: 240_000 });
  await expect(page.getByTestId('recording-totals')).toContainText('Recordings');
  // c1 from the phone app, c2's audio came from the group ("Both"), g-9 only in the group.
  await expect(page.getByTestId('source-phone').first()).toBeVisible();
  await expect(page.getByTestId('source-both').first()).toBeVisible();
  await expect(page.getByTestId('recording-group:g-9')).toContainText('WhatsApp group');

  await page.getByTestId('source-filter').click();
  await page.getByRole('option', { name: 'WhatsApp group' }).click();
  await expect(page.getByTestId('recording-group:g-9')).toBeVisible();
  await expect(page.getByTestId('source-phone')).toHaveCount(0);
});

test('old report URLs open the Team app tab and keep their query', async ({ page }) => {
  test.setTimeout(300_000);
  await mockTeamApis(page);
  await page.goto('/dashboard/agent-health?from=2026-11-10', { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await expect(page).toHaveURL(/\/dashboard\/team\?.*tab=people/, { timeout: 240_000 });
  await expect(page).toHaveURL(/issues=1/);
  await expect(page).toHaveURL(/from=2026-11-10/);
  await page.goto('/dashboard/call-report', { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await expect(page).toHaveURL(/\/dashboard\/team\?.*tab=calls/, { timeout: 240_000 });
});

test('Desktop window: tabs and day range sit in the title bar', async ({ page }) => {
  test.setTimeout(300_000);
  await mockTeamApis(page, { desktop: true });
  await page.goto('/dashboard/team?tab=people', { waitUntil: 'domcontentloaded', timeout: 240_000 });
  const tools = page.locator('#vq-window-tools');
  await expect(tools.getByTestId('team-tabs')).toBeVisible({ timeout: 240_000 });
  await expect(tools.getByTestId('team-range-compact')).toBeVisible();
  await expect(page.getByTestId('team-filters')).toHaveCount(0);
  await tools.getByTestId('team-tabs').getByText('Calls').click();
  await expect(page).toHaveURL(/tab=calls/);
});
