import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  AI_TUNEUP_CATALOGUE,
  AI_TUNEUP_TASKS_BY_KEY,
  R2_USAGE_COLUMNS,
  tasksForWeek,
  THRESHOLDS,
} from './ai-tuneup.catalogue.js';
import type { TuneupCheckContext } from './ai-tuneup.types.js';
import { fakeDb, type Responder } from './test-utils/fake-db.js';

const MCP_DIR = path.resolve(__dirname, '../mcp');
const toolNamesIn = (file: string): Set<string> => {
  const src = fs.readFileSync(path.join(MCP_DIR, file), 'utf8');
  return new Set([...src.matchAll(/(?:name:\s*|\btool\(\s*)'([a-z0-9_]+)'/g)].map((m) => m[1]));
};

function ctx(
  responders: Responder[] = [],
  over: Partial<TuneupCheckContext> = {},
): { ctx: TuneupCheckContext; db: ReturnType<typeof fakeDb> } {
  const db = fakeDb(responders);
  return {
    db,
    ctx: {
      orgId: 'org-1',
      tz: 'Asia/Kolkata',
      weekStart: new Date('2026-11-01T18:30:00.000Z'),
      now: new Date('2026-11-04T10:00:00.000Z'),
      db: db as any,
      orgSettings: {},
      usageColumns: new Set(),
      ...over,
    },
  };
}

/** The stubbed context's `now`; rows that depend on age are built from it, not the wall clock. */
const NOW_MS = new Date('2026-11-04T10:00:00.000Z').getTime();

const FINDING_KEYS = ['computedAt', 'severity', 'nothingToDo', 'summary', 'numbers', 'items'];

describe('AI Tune-up catalogue — integrity', () => {
  it('has 15 tasks: 3 always-on + 3 per rotation week, unique keys and positions 1..6 per week', () => {
    expect(AI_TUNEUP_CATALOGUE).toHaveLength(15);
    expect(new Set(AI_TUNEUP_CATALOGUE.map((t) => t.key)).size).toBe(15);
    expect(AI_TUNEUP_CATALOGUE.filter((t) => t.kind === 'always_on' && t.week === 0)).toHaveLength(3);
    for (const week of [1, 2, 3, 4]) {
      const tasks = tasksForWeek(week);
      expect(tasks).toHaveLength(6);
      expect(tasks.map((t) => t.position)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(tasks.filter((t) => t.kind === 'rotating')).toHaveLength(3);
    }
  });

  it('owner time per week stays within 30 minutes', () => {
    for (const week of [1, 2, 3, 4]) {
      const minutes = tasksForWeek(week).reduce((s, t) => s + t.estimatedMinutes, 0);
      expect(minutes).toBeLessThanOrEqual(30);
      expect(minutes).toBeGreaterThan(0);
    }
  });

  it('every ownerPart has stable choice keys, perItem tasks carry maxItems, texts are English', () => {
    for (const t of AI_TUNEUP_CATALOGUE) {
      expect(t.title).toMatch(/^[\x20-\x7E’]+$/);
      expect(t.why.length).toBeGreaterThan(10);
      expect(t.steps.length).toBeGreaterThan(0);
      if (t.ownerPart) {
        expect(t.ownerPart.choices.length).toBeGreaterThanOrEqual(2);
        for (const c of t.ownerPart.choices) expect(c.key).toMatch(/^[a-z_]+$/);
        expect(new Set(t.ownerPart.choices.map((c) => c.key)).size).toBe(t.ownerPart.choices.length);
        if (t.ownerPart.perItem) expect(t.ownerPart.maxItems).toBeGreaterThan(0);
      }
    }
  });

  it('every mcpTools name is declared in the MCP tool catalogue, write tools flagged', () => {
    const declared = new Set<string>([
      ...toolNamesIn('mcp-tools.catalog.ts'),
      ...toolNamesIn('mcp-orchestration.tools.ts'),
      ...toolNamesIn('mcp-coverage.tools.ts'),
    ]);
    for (const t of AI_TUNEUP_CATALOGUE) {
      expect(t.mcpTools.length).toBeGreaterThan(0);
      for (const tool of t.mcpTools) {
        expect({ task: t.key, tool: tool.name, declared: declared.has(tool.name) }).toEqual({ task: t.key, tool: tool.name, declared: true });
        if (/^(update|create|approve|reject|rollback|resume|assign|renotify|save|ignore|disable)_/.test(tool.name)) {
          expect({ task: t.key, tool: tool.name, write: tool.write }).toEqual({ task: t.key, tool: tool.name, write: true });
        }
      }
    }
    expect(AI_TUNEUP_TASKS_BY_KEY.pending_rule_reviews.mcpTools.find((x) => x.name === 'run_rule_replay')?.costly).toBe(true);
    expect(AI_TUNEUP_TASKS_BY_KEY.judge_precision.mcpTools.find((x) => x.name === 'check_rule_conflicts')?.costly).toBe(true);
  });

  it('every catalogue key has web text (title, why, question, every choice) and no webTuneup.task key is orphaned (spec §8/§11)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../../frontend/src/i18n/app/webTuneup.ts'), 'utf8');
    const keys = new Set([...src.matchAll(/'(webTuneup\.task\.[a-z_]+\.(?:title|why|question|choice\.[a-z_]+))'/g)].map((m) => m[1]));
    const expected = new Set<string>();
    for (const t of AI_TUNEUP_CATALOGUE) {
      expected.add(`webTuneup.task.${t.key}.title`);
      expected.add(`webTuneup.task.${t.key}.why`);
      if (t.ownerPart) {
        expected.add(`webTuneup.task.${t.key}.question`);
        for (const c of t.ownerPart.choices) expected.add(`webTuneup.task.${t.key}.choice.${c.key}`);
      }
    }
    expect([...expected].filter((k) => !keys.has(k))).toEqual([]);
    expect([...keys].filter((k) => !expected.has(k))).toEqual([]);
  });

  it('never reads ai_usage_logs in a check, and the nightly job never touches its metadata', () => {
    const catalogue = fs.readFileSync(path.join(__dirname, 'ai-tuneup.catalogue.ts'), 'utf8');
    expect(catalogue).not.toMatch(/ai_usage_logs/);
    const health = fs.readFileSync(path.join(__dirname, 'ai-tuneup-health.service.ts'), 'utf8').split('\n');
    health.forEach((line, i) => {
      if (!line.includes('ai_usage_logs')) return;
      const statement = health.slice(Math.max(0, i - 12), i + 3).join('\n');
      expect(statement).not.toMatch(/metadata/);
    });
    expect(R2_USAGE_COLUMNS).toEqual(['lead_id', 'turn_id', 'tools_hash', 'cache_created_tokens', 'language']);
  });
});

describe('AI Tune-up catalogue — checks with a stubbed db', () => {
  it('every check returns a TuneupFindings shape on an empty database', async () => {
    for (const t of AI_TUNEUP_CATALOGUE) {
      const { ctx: c } = ctx();
      const f = await t.check(c);
      for (const k of FINDING_KEYS) expect(f).toHaveProperty(k);
      expect(['ok', 'watch', 'act']).toContain(f.severity);
      expect(Array.isArray(f.summary)).toBe(true);
      expect(Array.isArray(f.items)).toBe(true);
    }
  });

  /** Every item the web lists must say what it is (label) and what a decision refers to (id). */
  function expectStableItems(items: Array<Record<string, unknown>>) {
    for (const it of items) {
      expect(typeof it.id).toBe('string');
      expect(String(it.id).length).toBeGreaterThan(0);
      expect(typeof it.label).toBe('string');
      expect(String(it.label).length).toBeGreaterThan(3);
    }
  }
  afterEach(() => {
    const produced = producedFindings.splice(0);
    for (const f of produced) expectStableItems(f.items);
  });
  const producedFindings: Array<{ items: Array<Record<string, unknown>> }> = [];
  for (const t of AI_TUNEUP_CATALOGUE) {
    const original = t.check;
    t.check = async (c) => {
      const f = await original(c);
      producedFindings.push(f);
      return f;
    };
  }

  it('label_mistakes: nothingToDo only with 0 unlabelled; priority order + max 3 per cluster; progress', async () => {
    const mk = (i: number, cluster: string, prio: number, extra: Record<string, unknown> = {}) => ({
      id: `m${i}`,
      cluster_key: cluster,
      description: 'desc',
      source: 'validate_block',
      status: 'open',
      created_at: new Date(Date.now() - i * 60_000).toISOString(),
      message_id: null,
      conversation_id: null,
      prio,
      ai_reply: 'Pakka dealer price milega',
      customer_line: 'rate?',
      ...extra,
    });
    const { ctx: c } = ctx([
      { match: /AS unlabelled/, rows: [{ unlabelled: 9 }] },
      { match: /HAVING count\(\*\) FILTER[\s\S]*ORDER BY 2 DESC LIMIT 1/, rows: [{ cluster_key: 'spike', recent: 6, previous: 1 }] },
      { match: /WITH ranked AS/, rows: [mk(1, 'spike', 5), mk(2, 'spike', 5), mk(3, 'spike', 5), mk(4, 'promise', 1), mk(5, 'other', 4), mk(6, 'nr', 3)] },
      { match: /reviewed_at >= \?/, rows: [{ done: 4 }] },
      { match: /AS false_positive[\s\S]*GROUP BY 1 ORDER BY 2 DESC LIMIT 50/, rows: [{ cluster_key: 'spike', reviewed: 10, false_positive: 4 }] },
    ]);
    const f = await AI_TUNEUP_TASKS_BY_KEY.label_mistakes.check(c);
    expect(f.nothingToDo).toBe(false);
    expect(f.progress).toEqual({ done: 4, target: THRESHOLDS.labelTarget });
    expect(f.items[0].clusterKey).toBe('promise');
    expect(f.items.slice(1, 4).map((i) => i.clusterKey)).toEqual(['spike', 'spike', 'spike']);
    expect(f.items[4].clusterKey).toBe('nr');
    expect(f.numbers['judgePrecision.spike']).toBe(40);

    const { ctx: empty } = ctx([{ match: /AS unlabelled/, rows: [{ unlabelled: 0 }] }]);
    expect((await AI_TUNEUP_TASKS_BY_KEY.label_mistakes.check(empty)).nothingToDo).toBe(true);
  });

  it('pending_rule_reviews: nothingToDo only with 0 pending and 0 flagged watches; overdue watch is a watch', async () => {
    const { ctx: c } = ctx([
      { match: /FROM ai_rule_watches/, rows: [{ id: 'w1', rule_id: 'r1', verdict: 'watching', check_7d_at: '2026-10-01', updated_at: '2026-10-01', rule_name: 'X' }] },
    ]);
    const f = await AI_TUNEUP_TASKS_BY_KEY.pending_rule_reviews.check(c);
    expect(f.nothingToDo).toBe(true);
    expect(f.severity).toBe('watch');
    expect(f.numbers.replayCalibrated).toBe(0);
    const { ctx: c2 } = ctx([
      { match: /FROM ai_learning_reviews/, rows: [{ id: 'p1', proposed_rule: 'Never promise', created_at: new Date(NOW_MS - 5 * 86_400_000).toISOString(), replay_status: 'running', replay_at: new Date(NOW_MS - 2 * 3_600_000).toISOString() }] },
    ]);
    const f2 = await AI_TUNEUP_TASKS_BY_KEY.pending_rule_reviews.check(c2);
    expect(f2.nothingToDo).toBe(false);
    expect(f2.items[0]).toMatchObject({ type: 'proposal', ageDays: 5, replay: expect.objectContaining({ stuck: true }) });
  });

  it('provider_errors: waiting chats or a tripped cap act; clean org is nothing to do', async () => {
    const { ctx: c } = ctx([{ match: /FROM conversations/, rows: [{ waiting: 3, oldest: new Date(NOW_MS - 5 * 3_600_000).toISOString() }] }], {
      monitoringStats: async () => ({ totalCost: 1, promptTokens: 1, cachedTokens: 0, breakdown: [{ operation: 'general_chat', count: 10, totalTokens: 1 }] }),
      spendCap: async () => ({ dailySpendCapUsd: 5, spentTodayUsd: 1, pausedAt: null }),
    });
    const f = await AI_TUNEUP_TASKS_BY_KEY.provider_errors.check(c);
    expect(f.severity).toBe('act');
    expect(f.numbers).toMatchObject({ waiting: 3, oldestWaitingHours: 5, providerErrors: 0, spendCapPaused: 0 });
    // Failed calls are counted from the monitoring `errors` counter (metadata.failed), never from the operation name.
    const { ctx: failing } = ctx([{ match: /FROM conversations/, rows: [{ waiting: 0, oldest: null }] }], {
      monitoringStats: async () => ({ totalCost: 1, promptTokens: 1, cachedTokens: 0, errors: 4, breakdown: [{ operation: 'general_chat', count: 10, totalTokens: 1, errors: 3 }, { operation: 'extraction_error', count: 2, totalTokens: 0, errors: 1 }] }),
      spendCap: async () => ({ dailySpendCapUsd: 5, spentTodayUsd: 1, pausedAt: null }),
    });
    const fe = await AI_TUNEUP_TASKS_BY_KEY.provider_errors.check(failing);
    expect(fe.severity).toBe('watch');
    expect(fe.numbers.providerErrors).toBe(4);
    expect(fe.items.map((i) => i.id)).toEqual(['general_chat', 'extraction_error']);
    expect(fe.decisionNeeded).toBe(false);
    const { ctx: clean } = ctx([{ match: /FROM conversations/, rows: [{ waiting: 0, oldest: null }] }], {
      monitoringStats: async () => ({ totalCost: 0, promptTokens: 0, cachedTokens: 0, breakdown: [] }),
      spendCap: async () => ({ dailySpendCapUsd: 5, spentTodayUsd: 0, pausedAt: null }),
    });
    expect((await AI_TUNEUP_TASKS_BY_KEY.provider_errors.check(clean)).nothingToDo).toBe(true);
  });

  it('money_and_cache: reads only the nightly snapshot; cache 60% / pace 85% / cost ±15% boundaries; R2 keys unavailable', async () => {
    const snapshot = (over: Record<string, unknown>) => ({
      computedAt: '2026-11-04T03:00:00Z',
      spend7d: 7,
      spendPrev7d: 7,
      cacheHitPct: 60,
      cacheHitPrevPct: 62,
      costPerReply: 0.0115,
      costPerReplyPrev: 0.01,
      ...over,
    });
    const cap = async () => ({ dailySpendCapUsd: 1.18, spentTodayUsd: 0.2, pausedAt: null });
    const { ctx: ok, db } = ctx([], { nightly: snapshot({}), spendCap: cap });
    const f = await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(ok);
    expect(db.execute).not.toHaveBeenCalled();
    expect(f.nothingToDo).toBe(true); // pace 84.7%, cache 60, drop 2, cost +15%
    expect(f.unavailable).toEqual(expect.arrayContaining(['costPerReplyExact', 'distinctToolArraysPerDay', 'cacheWriteSharePct']));
    expect(f.numbers.suggestedCapUsd).toBe(1.2);

    const { ctx: low } = ctx([], { nightly: snapshot({ cacheHitPct: 59.9 }), spendCap: cap });
    expect((await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(low)).nothingToDo).toBe(false);
    const { ctx: drop } = ctx([], { nightly: snapshot({ cacheHitPct: 70, cacheHitPrevPct: 80.1 }), spendCap: cap });
    expect((await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(drop)).severity).toBe('watch');
    const { ctx: cost } = ctx([], { nightly: snapshot({ costPerReply: 0.0126 }), spendCap: cap });
    expect((await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(cost)).severity).toBe('watch');
    const { ctx: noCap } = ctx([], { nightly: snapshot({}), spendCap: async () => ({ dailySpendCapUsd: null, spentTodayUsd: 0, pausedAt: null }) });
    expect((await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(noCap)).severity).toBe('act');
    const { ctx: pace } = ctx([], { nightly: snapshot({}), spendCap: async () => ({ dailySpendCapUsd: 1.17, spentTodayUsd: 0, pausedAt: null }) });
    const fp = await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(pace);
    expect(fp.nothingToDo).toBe(false);
    expect(fp.severity).toBe('watch'); // 85–100% of the cap is the watch band: no cap question
    expect(fp.decisionNeeded).toBe(false);
    const { ctx: over } = ctx([], { nightly: snapshot({}), spendCap: async () => ({ dailySpendCapUsd: 0.9, spentTodayUsd: 0, pausedAt: null }) });
    const fov = await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(over);
    expect(fov.severity).toBe('act');
    expect(fov.decisionNeeded).toBe(true);
    const { ctx: none } = ctx([], { nightly: null, spendCap: cap });
    const f0 = await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(none);
    expect(f0.nothingToDo).toBe(false);
    expect(f0.nightly).toBe(true);
    expect(f0.decisionNeeded).toBe(false); // no snapshot: nothing to ask yet
    const { ctx: models } = ctx([], { nightly: snapshot({ byModel: [{ model: 'gemini-3.1-flash-lite', provider: 'gemini', calls: 10, cost: 0.02, costPerReply: null }] }), spendCap: cap });
    expect((await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(models)).items[0]).toMatchObject({ id: 'gemini-3.1-flash-lite', label: expect.stringContaining('10 calls') });
    const { ctx: r2 } = ctx([], { nightly: snapshot({}), spendCap: cap, usageColumns: new Set(['turn_id', 'tools_hash', 'cache_created_tokens']) });
    expect((await AI_TUNEUP_TASKS_BY_KEY.money_and_cache.check(r2)).unavailable).toEqual([]);
  });

  it('judge_precision: flags >= 5 reviewed and >= 40% false, otherwise "not enough labels"', async () => {
    const rows = (reviewed: number, fp: number) => [{ cluster_key: 'judge:x', rule_id: 'r1', reviewed, false_positive: fp }];
    const { ctx: flag } = ctx([{ match: /source = 'validate_block'/, rows: rows(5, 2) }]);
    const f = await AI_TUNEUP_TASKS_BY_KEY.judge_precision.check(flag);
    expect(f.items).toHaveLength(1);
    expect(f.items[0]).toMatchObject({ id: 'r1', label: expect.stringContaining('judge:x'), falseBlockPct: 40, choices: ['keep', 'soften', 'off'] });
    const { ctx: under } = ctx([{ match: /source = 'validate_block'/, rows: rows(4, 4) }]);
    const f2 = await AI_TUNEUP_TASKS_BY_KEY.judge_precision.check(under);
    expect(f2.items).toHaveLength(0);
    expect(f2.severity).toBe('watch');
    expect(f2.summary[0]).toMatch(/4\/5/);
    const { ctx: fine } = ctx([{ match: /source = 'validate_block'/, rows: rows(10, 3) }]);
    expect((await AI_TUNEUP_TASKS_BY_KEY.judge_precision.check(fine)).nothingToDo).toBe(true);
  });

  it('handoff_health: noise 20% / no-reply 20% boundaries and suggested words exclude ignore words', async () => {
    const base = (noReply: number, quick: number): Responder[] => [
      { match: /AS no_human_reply/, rows: [{ opened: 10, no_human_reply: noReply }] },
      { match: /AS quick/, rows: [{ total: 10, quick }] },
      { match: /regexp_split_to_table/, rows: [{ token: 'namaste', hits: 4 }, { token: 'rate', hits: 2 }] },
    ];
    const { ctx: fine, db } = ctx(base(1, 1), { orgSettings: { pausedReplyIgnoreWords: ['namaste'] } });
    const f = await AI_TUNEUP_TASKS_BY_KEY.handoff_health.check(fine);
    expect(f.nothingToDo).toBe(true);
    expect(f.items.map((i) => i.token)).toEqual(['rate']);
    expect(f.items[0]).toMatchObject({ id: 'word:rate', label: expect.stringContaining('"rate"'), choices: ['add_ignore_word', 'leave'] });
    // "Human reply" excludes the bot (system_agent), template / system sends and MCP sends in the
    // escalation count, the stale-chat filter and the ignore-word source alike.
    const human = "COALESCE(m.metadata->>'sentBy', '') NOT IN ('system', 'system_agent', 'mcp')";
    const noReply = db.calls.find((c) => /AS no_human_reply/.test(c))!;
    const stale = db.calls.find((c) => /paused_by_human/.test(c))!;
    const words = db.calls.find((c) => /regexp_split_to_table/.test(c))!;
    expect(noReply).toContain(human);
    expect(stale).toContain(human);
    expect(words).toContain("sender_type = 'customer'");
    expect(words).not.toMatch(/t\.description/);
    const { ctx: noisy } = ctx(base(1, 2));
    expect((await AI_TUNEUP_TASKS_BY_KEY.handoff_health.check(noisy)).nothingToDo).toBe(false);
    const { ctx: silent } = ctx(base(2, 1));
    expect((await AI_TUNEUP_TASKS_BY_KEY.handoff_health.check(silent)).nothingToDo).toBe(false);
  });

  it('followup_effect: attempt-3+ reply rate under 3% (n >= 20) acts; breaches act', async () => {
    const attempts = (replied: number) => [{ match: /WITH sent AS/, rows: [{ attempt_bucket: 1, sent: 50, replied: 10 }, { attempt_bucket: 3, sent: 100, replied }] }];
    const { ctx: fine } = ctx(attempts(3));
    expect((await AI_TUNEUP_TASKS_BY_KEY.followup_effect.check(fine)).nothingToDo).toBe(true);
    const { ctx: low } = ctx(attempts(2));
    const f = await AI_TUNEUP_TASKS_BY_KEY.followup_effect.check(low);
    expect(f.nothingToDo).toBe(false);
    expect(f.numbers.attempt3PlusReplyPct).toBe(2);
    expect(f.decisionNeeded).toBe(true);
    expect(f.items[1]).toMatchObject({ id: 'attempt:3', label: expect.stringContaining('Attempt 3+') });
    // Pause breaches are information (watch), not an owner decision, and only a person counts as the agent contact.
    const { ctx: breach, db } = ctx([...attempts(3), { match: /AS breaches/, rows: [{ breaches: 1 }] }], { orgSettings: { aiSettings: { followupPolicy: { agentContactPauseHours: 6 } } } });
    const fb = await AI_TUNEUP_TASKS_BY_KEY.followup_effect.check(breach);
    expect(fb.severity).toBe('watch');
    expect(fb.nothingToDo).toBe(false);
    expect(fb.decisionNeeded).toBe(false);
    expect(db.calls.find((c) => /AS breaches/.test(c))).toContain("COALESCE(m.metadata->>'sentBy', '') NOT IN ('system', 'system_agent', 'mcp')");
  });

  it('segment_accuracy: 10% correction / 5% unsegmented boundaries; no source tag → aiSets unavailable', async () => {
    const pairs = (corrected: number) => [
      { ai_type: 'Dealer', corrected_to: null, n: 100 - corrected, lead_ids: [] },
      { ai_type: 'Dealer', corrected_to: 'Contractor', n: corrected, lead_ids: ['l1'] },
    ];
    const mk = (corrected: number, unseg: number, tagged = 1): Responder[] => [
      { match: /WITH ai_sets AS/, rows: pairs(corrected) },
      { match: /AS unsegmented/, rows: [{ active: 100, unsegmented: unseg }] },
      { match: /metadata \? 'source'/, rows: [{ tagged }] },
    ];
    const { ctx: fine } = ctx(mk(9, 4));
    const f = await AI_TUNEUP_TASKS_BY_KEY.segment_accuracy.check(fine);
    expect(f.nothingToDo).toBe(true);
    expect(f.unavailable).toEqual([]);
    const { ctx: corr } = ctx(mk(10, 4));
    const f2 = await AI_TUNEUP_TASKS_BY_KEY.segment_accuracy.check(corr);
    expect(f2.nothingToDo).toBe(false);
    expect(f2.items[0]).toMatchObject({ id: 'Dealer->Contractor', label: expect.stringContaining('Contractor'), aiType: 'Dealer', correctedTo: 'Contractor' });
    const { ctx: unseg } = ctx(mk(0, 5));
    expect((await AI_TUNEUP_TASKS_BY_KEY.segment_accuracy.check(unseg)).nothingToDo).toBe(false);
    const { ctx: untagged } = ctx(mk(0, 0, 0));
    expect((await AI_TUNEUP_TASKS_BY_KEY.segment_accuracy.check(untagged)).unavailable).toEqual(['aiSets']);
  });

  it('stage_rule_reverts: flags > 25% with n >= 10 only', async () => {
    const rows = (moves: number, reverted: number) => [{ match: /WITH auto AS/, rows: [{ rule_id: 'r1', to_slug: 'visit', moves, reverted }] }];
    const { ctx: edge } = ctx(rows(10, 2));
    expect((await AI_TUNEUP_TASKS_BY_KEY.stage_rule_reverts.check(edge)).nothingToDo).toBe(true); // 20%
    const { ctx: exact } = ctx(rows(12, 3));
    expect((await AI_TUNEUP_TASKS_BY_KEY.stage_rule_reverts.check(exact)).nothingToDo).toBe(true); // 25% is not > 25%
    const { ctx: over, db } = ctx(rows(10, 3));
    const f = await AI_TUNEUP_TASKS_BY_KEY.stage_rule_reverts.check(over);
    expect(f.items).toHaveLength(1);
    expect(f.items[0]).toMatchObject({ id: 'r1', label: expect.stringContaining('3 of 10'), revertPct: 30, choices: ['require_exit', 'raise_confidence', 'switch_off'] });
    // Staff reverts carry toStageId (leads.service / ops forms), auto moves carry slugs: the auto
    // move's from-slug is resolved to the org's stage id and both keys are compared.
    const q = db.calls.find((c) => /WITH auto AS/.test(c))!;
    expect(q).toMatch(/LEFT JOIN lead_stages fs ON fs\.organization_id = a\.organization_id AND fs\.slug = a\.metadata->>'fromSlug'/);
    expect(q).toContain("b.metadata->>'toStageId' = auto.from_stage_id");
    expect(q).toContain("b.metadata->>'toSlug' = auto.from_slug");
    const { ctx: small } = ctx(rows(9, 9));
    expect((await AI_TUNEUP_TASKS_BY_KEY.stage_rule_reverts.check(small)).nothingToDo).toBe(true);
  });

  it('call_transcripts_check: nothing to do with 0 recordings or transcription off; otherwise picks one and counts the gold set', async () => {
    const { ctx: none } = ctx([{ match: /AS recordings28d/, rows: [{ recordings28d: 0 }] }]);
    const f0 = await AI_TUNEUP_TASKS_BY_KEY.call_transcripts_check.check(none);
    expect(f0.nothingToDo).toBe(true);
    expect(f0.progress).toBeUndefined();
    const { ctx: off } = ctx([{ match: /AS recordings28d/, rows: [{ recordings28d: 5 }] }], { orgSettings: { aiSettings: { callTranscription: false } } });
    expect((await AI_TUNEUP_TASKS_BY_KEY.call_transcripts_check.check(off)).nothingToDo).toBe(true);
    const { ctx: some } = ctx([
      { match: /AS recordings28d/, rows: [{ recordings28d: 5, recordings7d: 3, transcribed7d: 2, devanagari7d: 1, no_speaker7d: 0, short_transcribed7d: 0 }] },
      { match: /transcriptionSource' = 'human'/, rows: [{ corrected: 7 }] },
      { match: /LIMIT 1$/, rows: [{ id: 'n1', conversation_id: 'c1', active_lead_id: 'l1', stage: 'Visit', duration: 90, transcript_head: 'hello' }] },
    ]);
    const f = await AI_TUNEUP_TASKS_BY_KEY.call_transcripts_check.check(some);
    expect(f.nothingToDo).toBe(false);
    expect(f.progress).toEqual({ done: 7, target: THRESHOLDS.goldTranscriptTarget });
    expect(f.items[0]).toMatchObject({ id: 'n1', label: expect.stringContaining('90 s'), noteId: 'n1', durationSeconds: 90 });
    expect(f.decisionNeeded).toBe(true);
    expect(f.numbers.devanagariPct).toBe(50);
  });

  it('language_register: snapshot-driven, 1% / 10% boundaries', async () => {
    const lang = (scriptMismatch: number, registerDefection: number) => ({ language: { sampled: 1000, scriptMismatch, hinglish: 100, registerDefection, byLanguage: { hinglish: 100, english: 900 }, examples: [] } });
    const { ctx: fine, db } = ctx([], { nightly: lang(9, 9) });
    const f = await AI_TUNEUP_TASKS_BY_KEY.language_register.check(fine);
    expect(db.execute).not.toHaveBeenCalled();
    expect(f.nothingToDo).toBe(true);
    const { ctx: mismatch } = ctx([], { nightly: lang(10, 9) });
    expect((await AI_TUNEUP_TASKS_BY_KEY.language_register.check(mismatch)).nothingToDo).toBe(false);
    const { ctx: defect } = ctx([], { nightly: lang(0, 10) });
    const fd = await AI_TUNEUP_TASKS_BY_KEY.language_register.check(defect);
    expect(fd.nothingToDo).toBe(false);
    expect(fd.decisionNeeded).toBe(false); // nothing to approve without an example
    const { ctx: ex } = ctx([], { nightly: { language: { ...lang(0, 10).language, examples: [{ language: 'hinglish', customerLine: 'rate?', agentReply: 'Haan ji 180 hai', conversationId: 'c1' }] } } });
    const fe = await AI_TUNEUP_TASKS_BY_KEY.language_register.check(ex);
    expect(fe.decisionNeeded).toBe(true);
    expect(fe.items[0]).toMatchObject({ id: 'c1', label: expect.stringContaining('hinglish'), choices: ['approve', 'leave'] });
    const { ctx: none } = ctx([], { nightly: null });
    const f0 = await AI_TUNEUP_TASKS_BY_KEY.language_register.check(none);
    expect(f0.nothingToDo).toBe(false);
    expect(f0.unavailable).toEqual(['languageFromUsageLog']);
  });

  it('prompt_hygiene / offers_and_models / catalogue_gaps / new_mistake_cluster close on clean data and open on findings', async () => {
    const { ctx: hyg } = ctx([{ match: /is_core_rule = true/, rows: [{ rules: 26, chars: 5000 }] }], { maxCoreRules: async () => 25 });
    const fh = await AI_TUNEUP_TASKS_BY_KEY.prompt_hygiene.check(hyg);
    expect(fh.severity).toBe('act');
    expect(fh.decisionNeeded).toBe(true);
    expect(AI_TUNEUP_TASKS_BY_KEY.prompt_hygiene.ownerPart?.perItem).toBeFalsy(); // one Trim / Keep choice, decidable on the web without pair rows
    expect(AI_TUNEUP_TASKS_BY_KEY.prompt_hygiene.ownerPart?.choices.map((c) => c.key)).toEqual(['trim', 'keep']);
    // No sourced model sunset list yet (roadmap R3): a model in use never opens the card by itself.
    const { ctx: offers } = ctx([{ match: /FROM template_offers/, rows: [{ id: 'o1', title: 'Diwali', template_name: 'diwali', valid_until: '2026-10-01' }] }], {
      orgSettings: { aiSettings: { serviceModels: { replies: { provider: 'gemini', model: 'gemini-3.1-flash-lite' } } } },
    });
    const fo = await AI_TUNEUP_TASKS_BY_KEY.offers_and_models.check(offers);
    expect(fo.items.map((i) => i.type)).toEqual(['offer']);
    expect(fo.items[0]).toMatchObject({ id: 'o1', label: expect.stringContaining('Diwali'), expired: true, choices: ['extend', 'switch_off'] });
    const { ctx: onlyModel } = ctx([], { orgSettings: { aiSettings: { serviceModels: { replies: { provider: 'gemini', model: 'gemini-3.1-flash-lite' } } } } });
    expect((await AI_TUNEUP_TASKS_BY_KEY.offers_and_models.check(onlyModel)).nothingToDo).toBe(true);
    const { ctx: gaps } = ctx([
      { match: /FROM product_demand_misses/, rows: [{ name_key: 'onyx', name: 'Onyx', asks: 4, customers: 3 }] },
      { match: /coalesce\(base_price, 0\) <= 0/, rows: [{ products: 2 }] },
      { match: /FROM product_media/, rows: [{ products: 0 }] },
    ]);
    const fg = await AI_TUNEUP_TASKS_BY_KEY.catalogue_gaps.check(gaps);
    expect(fg.numbers).toMatchObject({ missingProducts: 1, productsWithoutPrice: 2, productsWithoutPhoto: 0 });
    expect(fg.items.map((i) => i.id)).toEqual(['missing:onyx', 'products_without_price']);
    expect(fg.items[0].label).toContain('Onyx');
    const { ctx: cluster } = ctx([{ match: /count\(review_id\) = 0/, rows: [{ cluster_key: 'promise:dealer', recent: 8, previous: 2, confirmed: 3, linked: 0, sample_ids: ['a'] }] }]);
    const fc = await AI_TUNEUP_TASKS_BY_KEY.new_mistake_cluster.check(cluster);
    expect(fc.severity).toBe('act');
    expect(fc.summary[0]).toMatch(/promise:dealer/);
  });
});
