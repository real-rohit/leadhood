// Writes the fixture JSON files (API response shapes of services/ai-employees*.service.ts).
// Times are relative to "now" when you run it: `node build.mjs` before recording.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const now = Date.now();
const ago = (min) => new Date(now - min * 60_000).toISOString();
const ahead = (days) => new Date(now + days * 86_400_000).toISOString();
const today = new Date().toISOString().slice(0, 10);

const base = {
  reportsTo: [{ userId: 'u-owner', name: 'Local Admin' }],
  watches: { userIds: ['u-agent1', 'u-agent2'], teamIds: [] },
  watched: [{ userId: 'u-agent1', name: 'Test Factory One' }, { userId: 'u-agent2', name: 'Test Sales One' }],
  tools: { read: true, pack: null },
  customerContact: false,
  createdAt: ago(60 * 24 * 10),
  updatedAt: ago(60),
};
const employees = [
  { ...base, id: 'emp-riya', name: 'Riya', title: 'Sales Supervisor', avatar: { icon: 'headset', color: 'success' }, job: 'Checks in with each salesperson and reports to you every evening.', duties: [{ id: 'd1', kind: 'check_in', at: '11:00', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], on: true }], dailyBudgetUsd: 1, status: 'active', template: 'sales_supervisor', spendTodayUsd: 0.22, spendWeekUsd: 1.4, lastRunAt: ago(2), lastReportAt: ago(60 * 14), lastReport: 'All 6 hot leads got a call today.' },
  { ...base, id: 'emp-arjun', name: 'Arjun', title: 'Follow-up Desk', avatar: { icon: 'bell', color: 'warning' }, job: 'Finds leads with a missed follow-up and lines up the next one.', duties: [{ id: 'd2', kind: 'audit', at: '10:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'], on: true }], dailyBudgetUsd: 1, status: 'active', template: 'followup_desk', spendTodayUsd: 0.4, spendWeekUsd: 2.1, lastRunAt: ago(25), lastReportAt: ago(60 * 20), lastReport: '3 leads had no next follow-up.' },
  { ...base, id: 'emp-meera', name: 'Meera', title: 'Quality Auditor', avatar: { icon: 'shield', color: 'info' }, job: 'Reads the team day from data and reports facts.', duties: [{ id: 'd3', kind: 'report', at: '19:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'], on: true }], dailyBudgetUsd: 1, status: 'paused', template: 'quality_auditor', spendTodayUsd: 0, spendWeekUsd: 0.6, lastRunAt: ago(60 * 30), lastReportAt: ago(60 * 30), lastReport: 'Replies were slow after 6 pm.' },
];

const run = (id, employeeId, dutyKind, status, startedMin, summary, extra = {}) => ({ id, employeeId, dutyId: null, dutyKind, trigger: 'schedule', status, costUsd: 0.04, startedAt: ago(startedMin), finishedAt: status === 'running' ? null : ago(startedMin - 1), outcome: { summary }, error: null, ...extra });
const runs = {
  'emp-riya': [run('run-r1', 'emp-riya', 'check_in', 'running', 2, 'Checking in with Test Factory One'), run('run-r2', 'emp-riya', 'audit', 'done', 35, 'Checked 18 chats from yesterday'), run('run-r3', 'emp-riya', 'task', 'done', 55, 'Added 4 follow-ups')],
  'emp-arjun': [run('run-a1', 'emp-arjun', 'audit', 'waiting_approval', 25, 'Wants to send 2 reminders'), run('run-a2', 'emp-arjun', 'audit', 'done', 300, 'Found 3 leads without a next step')],
  'emp-meera': [],
};

const hold = (id, leadName, text, min) => ({
  id, employeeId: 'emp-arjun', employeeName: 'Arjun', employeeAvatar: { icon: 'bell', color: 'warning' }, sponsorName: 'Local Admin', runId: 'run-a1', leadId: `lead-${id}`, leadName,
  tool: 'send_whatsapp_template', tier: 3, args: { templateName: 'followup_reminder' }, editedArgs: null, preview: { text, effect: 'send' },
  reason: { kind: 'hold.reason.customer_message', params: {} }, recipients: 1, amountInr: null, trigger: { kind: 'schedule', dutyKind: 'audit', viaEvent: false, viaWakeup: false },
  browser: null, approvers: [{ userId: 'u-owner', name: 'Local Admin' }], status: 'pending', stale: false, alwaysAllowable: true, expiresAt: ahead(1), createdAt: ago(min), decidedBy: null, decidedAt: null, decisionNote: null,
});
const holds = { 'emp-arjun': [hold('hold-1', 'Ramesh Marble', 'Send follow-up reminder to Ramesh Marble', 25), hold('hold-2', 'Sharma Granites', 'Send follow-up reminder to Sharma Granites', 24)], 'emp-riya': [], 'emp-meera': [] };

const summaries = { employees: employees.map((e) => ({ id: e.id, preset: 'assistant', phase: e.id === 'emp-arjun' ? 'shadow' : 'live', shadowUntil: e.id === 'emp-arjun' ? ahead(4) : null, sponsorUserId: 'u-owner', stoppedAt: null, pendingHolds: holds[e.id].length })) };
const status = { on: true, browserHands: false, browserHandsEmployees: false, actLikeMeLive: false, inrPerUsd: 84, canManage: true, isOwner: true };

const budget = (spentUsd, sentToday) => ({ limitUsd: 1, spentTodayUsd: spentUsd, spentWeekUsd: spentUsd * 5, limitInr: 84, spentTodayInr: Math.round(spentUsd * 84), spentWeekInr: Math.round(spentUsd * 84 * 5), maxInr: 840, inrPerUsd: 84, quietHours: { from: '21:00', to: '09:00' }, perEmployeePerDay: 50, perEmployeePerDayEvolution: 30, sentToday });
const probation = {
  'emp-riya': { phase: 'live', shadowUntil: null, shadowDays: 7, wouldDoSoFar: 0, deniedSoFar: 0, flagsSoFar: 0, result: { matches: 17, total: 20, wouldDo: 20, missedTeamActions: 1, forbiddenAttempts: 0, failed: false, scoredAt: ago(60 * 24 * 3) } },
  'emp-arjun': { phase: 'shadow', shadowUntil: ahead(4), shadowDays: 7, wouldDoSoFar: 9, deniedSoFar: 1, flagsSoFar: 0, result: null },
  'emp-meera': { phase: 'live', shadowUntil: null, shadowDays: 7, wouldDoSoFar: 0, deniedSoFar: 0, flagsSoFar: 0, result: { matches: 11, total: 20, wouldDo: 20, missedTeamActions: 5, forbiddenAttempts: 0, failed: false, scoredAt: ago(60 * 24 * 9) } },
};
const diary = (id, items) => ({ employeeId: id, date: today, timezone: 'Asia/Kolkata', spentUsd: 0.2, spentInr: 17, items, counts: { problems: items.filter((i) => i.section === 'problems').length, held: items.filter((i) => i.section === 'held').length, done: items.filter((i) => i.section === 'done').length } });
const diaries = {
  'emp-riya': diary('emp-riya', [{ section: 'done', at: ago(120), kind: 'diary.done', params: { tool: 'create_followup', leadName: 'Gupta Tiles' }, undoable: true, journalId: 'j-r1' }, { section: 'done', at: ago(240), kind: 'diary.done', params: { tool: 'add_lead_note', leadName: 'Jain Stone' } }]),
  'emp-arjun': diary('emp-arjun', [{ section: 'held', at: ago(25), kind: 'diary.held', params: { tool: 'send_whatsapp_template' }, holdId: 'hold-1' }, { section: 'held', at: ago(24), kind: 'diary.held', params: { tool: 'send_whatsapp_template' }, holdId: 'hold-2' }]),
  'emp-meera': diary('emp-meera', []),
};
const jrow = (id, tool, leadName, min, undoable) => ({ id, seq: 1, kind: 'write', group: 'done', tool, tier: 2, runId: null, holdId: null, holdStatus: null, leadId: `lead-${id}`, leadName, actorKind: 'employee', result: { kind: 'diary.done', params: { tool } }, undone: false, undoable, createdAt: ago(min) });
const journal = { 'emp-riya': { rows: [jrow('j-r1', 'create_followup', 'Gupta Tiles', 120, true), jrow('j-r2', 'add_lead_note', 'Jain Stone', 240, false)], nextCursor: null }, 'emp-arjun': { rows: [], nextCursor: null }, 'emp-meera': { rows: [jrow('j-m1', 'add_lead_note', 'Patel Exports', 60 * 30, false)], nextCursor: null } };

const card = (e, unread) => ({ id: e.id, name: e.name, title: e.title, avatar: e.avatar, status: e.status, relation: 'boss', unread, lastText: e.lastReport, lastAt: e.lastReportAt });
const msg = (id, role, kind, text, min) => ({ id, role, kind, text, blocks: [], createdAt: ago(min) });
const threads = {
  'emp-riya': { employee: card(employees[0], 0), readOnly: false, canApprove: true, messages: [msg('m1', 'assistant', 'report', 'Good evening! All 6 hot leads got a call today. Test Sales One closed 1 order.', 60 * 14), msg('m2', 'user', 'chat', 'Great. Remind them about Gupta Tiles tomorrow.', 60 * 13), msg('m3', 'assistant', 'chat', 'Done. I added a follow-up for tomorrow 11 am.', 60 * 13)] },
  'emp-arjun': { employee: card(employees[1], 2), readOnly: false, canApprove: true, messages: [msg('m4', 'assistant', 'audit', 'I found 2 leads with no reply for 3 days. I want to send them a reminder. Please say OK.', 25)] },
  'emp-meera': { employee: card(employees[2], 0), readOnly: false, canApprove: true, messages: [msg('m5', 'assistant', 'report', 'Replies were slow after 6 pm yesterday.', 60 * 30)] },
};

const out = {
  'list.json': { employees },
  'team.json': { employees: employees.map((e) => card(e, e.id === 'emp-arjun' ? 2 : 0)) },
  'v2-status.json': status,
  'v2-summaries.json': summaries,
  'runs.json': runs,
  'holds.json': holds,
  'budget.json': { 'emp-riya': budget(0.22, 18), 'emp-arjun': budget(0.4, 34), 'emp-meera': budget(0, 0) },
  'probation.json': probation,
  'diary.json': diaries,
  'journal.json': journal,
  'threads.json': threads,
};
for (const [name, data] of Object.entries(out)) writeFileSync(join(here, name), `${JSON.stringify(data, null, 2)}\n`);
console.log(`wrote ${Object.keys(out).length} fixtures`);
