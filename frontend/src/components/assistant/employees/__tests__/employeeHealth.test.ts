/**
 * Why an AI employee is not working (prod audit 2026-11-18, see aie-health.md).
 * Run: npm run test:employee-health   (from frontend/)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { employeeHealth, IDLE_AFTER_MS } from '../employeeHealth';
import type { AiEmployee, EmployeeRun } from '../../../../services/ai-employees.service';
import type { V2Summary } from '../../../../services/ai-employees-v2.service';

const NOW = new Date('2026-11-18T06:00:00Z').getTime();
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const emp = (over: Partial<AiEmployee> = {}): AiEmployee =>
  ({ id: 'e1', name: 'Bot Fixer', status: 'active', duties: [{ id: 'd', kind: 'task', at: '21:15', days: ['mon'], on: true, text: 'x' }], createdAt: ago(200), lastRunAt: ago(10), ...over }) as AiEmployee;
const run = (over: Partial<EmployeeRun> = {}): EmployeeRun =>
  ({ id: 'r', employeeId: 'e1', dutyId: 'd', dutyKind: 'task', trigger: 'schedule', status: 'done', costUsd: 0, startedAt: ago(10), finishedAt: ago(10), outcome: { text: 'Report.' }, error: null, ...over }) as EmployeeRun;
const sum = (over: Partial<V2Summary> = {}): V2Summary => ({ id: 'e1', preset: null, phase: 'live', shadowUntil: null, sponsorUserId: null, stoppedAt: null, pendingHolds: 0, ...over });

describe('employeeHealth', () => {
  it('working fine = null', () => {
    assert.equal(employeeHealth(emp(), sum(), [run()], NOW), null);
  });

  it('paused (Vendor Manager) → Resume; Stop all → Resume; holds → Review approvals', () => {
    assert.deepEqual(employeeHealth(emp({ status: 'paused' }), sum(), [], NOW), { kind: 'paused', fix: 'resume' });
    assert.equal(employeeHealth(emp(), sum({ stoppedAt: ago(1) }), [], NOW)?.fix, 'resume_all');
    assert.deepEqual(employeeHealth(emp(), sum({ pendingHolds: 2 }), [run()], NOW), { kind: 'waiting', fix: 'approve', holds: 2 });
  });

  it('a capped run with no report (Bot Fixer, 11–17 Nov) is a problem; with a report it is fine', () => {
    const capped = run({ outcome: { text: '', stopped: 'cap:tokens', summary: '' } });
    assert.equal(employeeHealth(emp(), sum(), [capped], NOW)?.kind, 'capped');
    assert.equal(employeeHealth(emp(), sum(), [run({ outcome: { text: 'Found 3.', stopped: 'cap:tokens' } })], NOW), null);
  });

  it('the daily digest is not its own work; the latest own run decides', () => {
    const digest = run({ dutyKind: 'daily_digest', startedAt: ago(1), outcome: { summary: 'x' } });
    const failed = run({ status: 'failed', error: 'boom', startedAt: ago(3) });
    assert.deepEqual(employeeHealth(emp(), sum(), [digest, failed], NOW), { kind: 'failed', fix: 'open_runs', at: ago(3), error: 'boom' });
    // A later good run clears an older failure.
    assert.equal(employeeHealth(emp(), sum(), [run({ startedAt: ago(1) }), failed], NOW), null);
  });

  it('budget and AI credits', () => {
    assert.equal(employeeHealth(emp(), sum(), [run({ status: 'budget' })], NOW)?.fix, 'budget');
    assert.equal(employeeHealth(emp(), sum(), [run({ status: 'budget', outcome: { stopped: 'ai_credits' } })], NOW)?.kind, 'credits');
  });

  it('idle: duties on but no run for 36 h; duties off is not idle', () => {
    const old = new Date(NOW - IDLE_AFTER_MS - 60_000).toISOString();
    assert.equal(employeeHealth(emp({ lastRunAt: old }), sum(), [], NOW)?.kind, 'idle');
    assert.equal(employeeHealth(emp({ lastRunAt: null, createdAt: old }), sum(), [], NOW)?.fix, 'run_now');
    assert.equal(employeeHealth(emp({ lastRunAt: old, duties: [] }), sum(), [], NOW), null);
  });
});
