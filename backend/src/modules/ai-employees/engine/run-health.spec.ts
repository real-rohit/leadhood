import { sectionOf } from '../diary/diary.service.js';
import { jobToolNames, MAX_JOB_TOOLS } from './job-tools.util.js';
import { engineToolsFor } from './run-engine.service.js';
import { addCallTokens, capReached, wrapUpPrompt, type RunUsage } from './run-rules.util.js';

/** Prod health audit 2026-11-18: why AI employees ran but did not work (see aie-health.md). */
describe('AI employee run health', () => {
  const zero: RunUsage = { steps: 0, tokens: 0, activeMs: 0, costUsd: 0 };

  it('tokens count what the run holds (written tokens + the latest prompt), not every prompt again', () => {
    // Bot Fixer, 17 Nov: 3 steps of ~25k prompt each; the old sum (82,550) passed the 60k cap.
    let u = zero;
    for (const promptTokens of [18_000, 26_000, 34_000]) u = addCallTokens(u, { tokens: promptTokens + 500, promptTokens, completionTokens: 500 });
    expect(u.tokens).toBe(34_000 + 1_500);
    expect(u.completionTokens).toBe(1_500);
    expect(capReached({ ...u, steps: 3 })).toBeNull();
    // A context that really grows past 60k still stops the run.
    u = addCallTokens(u, { tokens: 61_000, promptTokens: 60_000, completionTokens: 1_000 });
    expect(capReached({ ...u, steps: 4 })).toEqual({ cap: 'tokens', limit: 60_000 });
  });

  it('a provider without a prompt / completion split keeps the old sum', () => {
    expect(addCallTokens({ ...zero, tokens: 100 }, { tokens: 250 }).tokens).toBe(350);
  });

  it('the wrap-up line asks for the report with no tool call, naming the cap', () => {
    const line = wrapUpPrompt('tokens');
    expect(line).toContain('tokens limit');
    expect(line).toContain('Do not call any tool');
    expect(line).toMatch(/what you found/);
  });

  it('tools named in the job and duty texts are found (BuyLead / Meta Lead auditors)', () => {
    const names = jobToolNames({
      job: 'Every morning read get_buylead_settings and list_buylead_decisions, then check get_buylead_roi.',
      duties: [{ text: 'Open get_meta_lead_forms and get_ad_lead_scores.' }, { text: null }, 'x'],
    });
    expect(names).toEqual(['get_buylead_settings', 'list_buylead_decisions', 'get_buylead_roi', 'get_meta_lead_forms', 'get_ad_lead_scores']);
    expect(jobToolNames({ job: null })).toEqual([]);
    const many = Array.from({ length: 50 }, (_, i) => `get_x${i}_y`).join(' ');
    expect(jobToolNames({ job: many })).toHaveLength(MAX_JOB_TOOLS);
  });

  it('the model is offered the pack plus the tools its job names, each once; unknown names drop out', () => {
    const known = new Set(['get_lead', 'search_leads', 'list_tasks', 'get_buylead_settings', 'get_meta_lead_forms']);
    const ports = { toolDefs: (names: readonly string[]) => names.filter((n) => known.has(n)).map((n) => ({ type: 'function' as const, function: { name: n } })) };
    const e = { template: 'blank', tools: { read: true, pack: 'blank' }, job: 'Check get_buylead_settings, list_tasks and made_up_tool.', duties: [{ text: 'Then get_meta_lead_forms.' }] };
    const names = engineToolsFor(e, ports).map((d) => d.function.name);
    expect(names).toEqual(expect.arrayContaining(['get_lead', 'get_buylead_settings', 'get_meta_lead_forms']));
    expect(names).not.toContain('made_up_tool');
    expect(names.filter((n) => n === 'list_tasks')).toHaveLength(1);
    // The side-panel employee keeps its fixed pack.
    const panel = engineToolsFor({ ...e, template: 'browser_panel', tools: null }, ports).map((d) => d.function.name);
    expect(panel).not.toContain('get_buylead_settings');
  });

  it('a run stopped at its cap is a problem in the diary, not "waiting"', () => {
    expect(sectionOf('diary.refused', 'refusal.run_cap')).toBe('problems');
    expect(sectionOf('diary.refused', 'refusal.tier')).toBe('held');
    expect(sectionOf('diary.held')).toBe('held');
    expect(sectionOf('diary.done')).toBe('done');
  });
});
