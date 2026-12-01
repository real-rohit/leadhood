/**
 * S4: every writer of a lead's stage leaves a stage_change activity and the ledger outcome
 * (`domainEvents.leadStageChanged`). One test per writer. Writers that go through `LeadsService.update`
 * are covered by its own transaction (activity) + emit; direct writers are checked at their write site in
 * the source, and the helper they use is exercised for real below.
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { leadActivities } from '../../../core/database/schema/index.js';
import { logStageMoveActivity } from './stage-move-log.util.js';

const SRC = join(__dirname, '..', '..', '..');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');

/** The code from `anchor` up to `span` characters on. */
function block(rel: string, anchor: string | RegExp, span = 2600): string {
  const text = read(rel);
  const at =
    typeof anchor === 'string' ? text.indexOf(anchor) : text.search(anchor);
  if (at < 0) throw new Error(`anchor not found in ${rel}: ${String(anchor)}`);
  return text.slice(at, at + span);
}

const writesActivity = (code: string) =>
  /type:\s*'stage_change'|'stage_change'|logStageMoveActivity\(|stageChangeActivity\(/.test(
    code,
  );
const emitsLedger = (code: string) => /leadStageChanged\(/.test(code);

describe('S4 stage writers: activity + ledger outcome', () => {
  it('LeadsService.update (UI, MCP update_lead, assistant, forms, auto-progression, routing actions, sales Won, undo)', () => {
    const tx = block(
      'modules/leads/leads.service.ts',
      '// Track stage change activity',
      900,
    );
    expect(tx).toMatch(/tx\.insert\(leadActivities\)/);
    expect(tx).toMatch(/stageChangeActivity\(/);
    const emit = block(
      'modules/leads/leads.service.ts',
      'if (dto.stageId && dto.stageId !== existing.stageId)\n      void this.domainEvents?.leadStageChanged',
      300,
    );
    expect(emitsLedger(emit)).toBe(true);
  });

  it('agent feedback in LeadsService (stage via feedback form)', () => {
    const code = block(
      'modules/leads/leads.service.ts',
      'description: `Stage updated to ${dto.stageId} via Agent Feedback`',
      2400,
    );
    expect(
      writesActivity(
        read('modules/leads/leads.service.ts').slice(
          read('modules/leads/leads.service.ts').indexOf('via Agent Feedback') -
            400,
        ),
      ),
    ).toBe(true);
    expect(emitsLedger(code)).toBe(true);
  });

  it('inbox action card submitAgentFeedback (fixed by S1)', () => {
    const code = block(
      'modules/inbox/services/action-card.service.ts',
      'stageId: body.stageId',
      1600,
    );
    expect(writesActivity(code)).toBe(true);
    expect(emitsLedger(code)).toBe(true);
  });

  it('follow-up auto-park to Future (no reply after the cap)', () => {
    const code = block(
      'modules/followups/followup-lifecycle.service.ts',
      'stageId: futureStageId,',
      3200,
    );
    expect(writesActivity(code)).toBe(true);
    expect(emitsLedger(code)).toBe(true);
  });

  it('auto-lost scanner: Instagram / Messenger leads without a phone', () => {
    const code = block(
      'modules/followups/auto-lost-scanner.service.ts',
      'UPDATE leads SET stage_id = ${lostStage.id}',
      900,
    );
    expect(writesActivity(code)).toBe(true);
    expect(emitsLedger(code)).toBe(true);
    expect(code).toMatch(/fromStageId: lead\.fromStageId/);
  });

  it('auto-lost scanner: silent leads go through the follow-up auto-park', () => {
    const code = block(
      'modules/followups/auto-lost-scanner.service.ts',
      'Auto-park scanner: Moving lead',
      400,
    );
    expect(code).toMatch(/markLeadFutureNoResponse\(/);
  });

  it('AI agent: customer opt-out (STOP) moves to Lost', () => {
    const code = block(
      'modules/ai/services/ai-agent.service.ts',
      'Opt-out detected for',
      2400,
    );
    expect(writesActivity(code)).toBe(true);
    expect(emitsLedger(code)).toBe(true);
  });

  it('AI agent: cancel request moves to Lost (by stage kind, org-scoped)', () => {
    const code = block(
      'modules/ai/services/ai-agent.service.ts',
      'Customer intent is CANCEL_REQUEST',
      2400,
    );
    expect(writesActivity(code)).toBe(true);
    expect(emitsLedger(code)).toBe(true);
    expect(code).toMatch(/s\.kind === 'lost'/);
    expect(code).toMatch(/eq\(leads\.organizationId, event\.organizationId\)/);
  });

  it('forms: lead actions on a linked entry move the stage through LeadsService.update', () => {
    const text = read('modules/leads/form-lead-link.service.ts');
    expect(text).toMatch(
      /this\.leadsService\.update\(organizationId, actorId, leadId, \{ stageId: actions\.stageId \}/,
    );
  });

  it('stage progression rules (auto) go through LeadsService.update', () => {
    const code = block(
      'modules/leads/stage-progression.service.ts',
      '{ stageId: target.id },',
      400,
    );
    expect(
      read('modules/leads/stage-progression.service.ts').slice(
        read('modules/leads/stage-progression.service.ts').indexOf(
          '{ stageId: target.id },',
        ) - 200,
      ),
    ).toMatch(/getLeadsService\(\)\.update\(/);
    expect(code).toMatch(/stageChangeDescription/);
  });

  it('routing actions and workflow actions (leads-action registrar) go through LeadsService.update', () => {
    const text = read('modules/leads/leads-action.registrar.ts');
    const sites = [
      ...text.matchAll(/\{ stageId: (payload\.stageId|targetStageId) \}/g),
    ];
    expect(sites.length).toBeGreaterThanOrEqual(3);
    for (const m of sites)
      expect(text.slice(Math.max(0, m.index - 250), m.index)).toMatch(
        /\.update\(/,
      );
  });

  it('sales ledger Won (S1) goes through LeadsService.update', () => {
    const text = read('modules/sales/sales-effects.service.ts');
    expect(
      text.slice(
        text.indexOf('{ stageId: won.id },') - 250,
        text.indexOf('{ stageId: won.id },'),
      ),
    ).toMatch(/leadsService\.update\(/);
  });

  it('mark as customer goes through LeadsService.update', () => {
    const text = read('modules/leads/leads.service.ts');
    const at = text.indexOf('{ stageId: wonStageId },');
    expect(text.slice(at - 200, at)).toMatch(/this\.update\(/);
  });

  it('imports and new leads only create leads (lead.created), never move an existing lead', () => {
    const imp = read('modules/leads/lead-import.processor.ts');
    expect(imp).not.toMatch(/stage_id\s*=|stageId:\s*[a-zA-Z]/);
    const svc = block(
      'modules/leads/leads.service.ts',
      '// Existing non-won/lost (or any non-deleted when importing as customer) → skip create.',
      3000,
    );
    expect(svc).not.toMatch(/\.update\(leads\)[\s\S]{0,200}stageId/);
  });

  it('bulk actions: only bulk reassign exists (no bulk stage move)', () => {
    const ctl = read('modules/leads/leads.controller.ts');
    expect(ctl).not.toMatch(/bulk[-_]?(stage|move)/i);
  });

  it('no other direct write of leads.stage_id in the app code', () => {
    const out = execSync(
      `grep -rlE "UPDATE leads SET[^;]*stage_id|\\.update\\(leads\\)" --include=*.ts ${SRC}/modules | grep -v spec || true`,
      { encoding: 'utf8' },
    );
    const known = new Set([
      'modules/ai/services/ai-agent.service.ts',
      'modules/followups/followup-lifecycle.service.ts',
      'modules/followups/auto-lost-scanner.service.ts',
      'modules/inbox/services/action-card.service.ts',
      'modules/leads/leads.service.ts',
    ]);
    // A file that updates leads but never sets stage_id is fine; flag only files that set the stage.
    const offenders = out
      .split('\n')
      .filter(Boolean)
      .map((f) => f.slice(SRC.length + 1))
      .filter((rel) => !known.has(rel))
      .filter((rel) =>
        /\.update\(leads\)[\s\S]{0,400}?\.set\(\{[\s\S]{0,300}?stageId:|UPDATE leads SET[^;`]*stage_id/.test(
          read(rel),
        ),
      );
    expect(offenders).toEqual([]);
  });
});

describe('logStageMoveActivity', () => {
  it('inserts a stage_change activity with from / to and the given text', async () => {
    const inserted: Array<{ table: unknown; values: Record<string, unknown> }> =
      [];
    const db = {
      insert: (table: typeof leadActivities) => ({
        values: (values: Record<string, unknown>) => {
          inserted.push({ table, values });
          return Promise.resolve();
        },
      }),
    };
    await logStageMoveActivity(db, {
      organizationId: 'org-1',
      leadId: 'lead-1',
      fromStageId: 'a',
      toStageId: 'b',
      toStageName: 'Lost',
      description: 'Moved to Lost: the customer opted out (STOP)',
      metadata: { source: 'ai_agent' },
    });
    expect(inserted).toHaveLength(1);
    expect(inserted[0].table).toBe(leadActivities);
    expect(inserted[0].values).toMatchObject({
      organizationId: 'org-1',
      leadId: 'lead-1',
      type: 'stage_change',
      description: 'Moved to Lost: the customer opted out (STOP)',
      metadata: { fromStageId: 'a', toStageId: 'b', source: 'ai_agent' },
    });
  });
});
