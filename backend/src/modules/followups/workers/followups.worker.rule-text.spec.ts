import { FollowupsWorker } from './followups.worker.js';

function worker(rule: { aiAssisted: boolean } | null) {
  const limit = jest.fn().mockResolvedValue(rule ? [rule] : []);
  const w = Object.create(FollowupsWorker.prototype) as FollowupsWorker;
  Object.assign(w, {
    db: {
      db: { select: () => ({ from: () => ({ where: () => ({ limit }) }) }) },
    },
  });
  return { w: w as any, limit };
}

describe('FollowupsWorker rule text', () => {
  const ruleFu = {
    type: 'rule_triggered',
    plannedMessage: 'Hi Ravi, your quote is ready. Any questions?',
    triggeredByRuleId: 'rule-1',
  };

  it('sends a rule text as written when the rule has AI customizing off', async () => {
    await expect(
      worker({ aiAssisted: false }).w.ruleOwnText(ruleFu),
    ).resolves.toBe('as_written');
  });

  it('lets the AI polish it when the rule allows', async () => {
    await expect(
      worker({ aiAssisted: true }).w.ruleOwnText(ruleFu),
    ).resolves.toBe('polish');
  });

  it('changes nothing for other follow-ups or a rule without its own text', async () => {
    const { w, limit } = worker({ aiAssisted: false });
    await expect(
      w.ruleOwnText({ ...ruleFu, type: 'ai_initiated' }),
    ).resolves.toBeNull();
    await expect(
      w.ruleOwnText({ ...ruleFu, plannedMessage: null }),
    ).resolves.toBeNull();
    expect(limit).not.toHaveBeenCalled();
    await expect(worker(null).w.ruleOwnText(ruleFu)).resolves.toBeNull();
  });
});
