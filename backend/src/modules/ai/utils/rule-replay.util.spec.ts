import {
  PROPOSED_RULE_ID,
  REPLAY_MAX_CASES,
  applyProposalToRules,
  buildReplayPrompt,
  failCaseVerdict,
  guardBudgetAfterFails,
  messageText,
  pickGuardCases,
  proposalTouchedRuleNames,
  replayCaseBudget,
  replayChatMessages,
  replaySinceDays,
  replayCalibration,
  replayCalibrationAllowance,
  summariseReplay,
  undraftableReason,
  type GuardCandidate,
  type ReplayRule,
} from './rule-replay.util.js';

const rules: ReplayRule[] = [
  { id: 'a', ruleName: 'Price Floor', content: 'Never go below floor.', tags: ['pricing'], isActive: true },
  { id: 'b', ruleName: 'Visit Push', content: 'Invite to showroom.', tags: ['visit'], isActive: true },
  { id: 'c', ruleName: 'Old Tone', content: 'Be formal.', tags: ['tone'], isActive: true },
  { id: 'd', ruleName: 'Switched Off', content: 'x', tags: ['x'], isActive: false },
];

describe('applyProposalToRules', () => {
  it('create adds an untagged rule and drops inactive ones', () => {
    const out = applyProposalToRules(rules, { action: 'create', ruleName: 'USD only abroad', proposedRule: 'Quote USD only to international buyers.', audience: 'international' });
    expect(out.map((r) => r.id)).toEqual(['a', 'b', 'c', PROPOSED_RULE_ID]);
    const added = out.find((r) => r.id === PROPOSED_RULE_ID)!;
    expect(added).toMatchObject({ content: 'Quote USD only to international buyers.', audience: 'international', tags: [] });
  });

  it('update replaces the text and clears tags when the text changes', () => {
    const out = applyProposalToRules(rules, { action: 'update', targetRuleId: 'a', proposedRule: 'Never quote below the floor price.' });
    const a = out.find((r) => r.id === 'a')!;
    expect(a.content).toBe('Never quote below the floor price.');
    expect(a.tags).toEqual([]);
    expect(a.ruleName).toBe('Price Floor');
    expect(out).toHaveLength(3);
  });

  it('update with the same text keeps tags; it switches an inactive target on', () => {
    const same = applyProposalToRules(rules, { action: 'update', targetRuleId: 'a', proposedRule: 'Never go below floor.', priority: 90 });
    expect(same.find((r) => r.id === 'a')).toMatchObject({ tags: ['pricing'], priority: 90 });
    const revived = applyProposalToRules(rules, { action: 'update', targetRuleId: 'd', proposedRule: 'y' });
    expect(revived.map((r) => r.id)).toContain('d');
  });

  it('merge updates the target and removes the merged rules', () => {
    const out = applyProposalToRules(rules, { action: 'merge', targetRuleId: 'b', mergeRuleIds: ['c'], proposedRule: 'Invite politely.' });
    expect(out.map((r) => r.id)).toEqual(['a', 'b']);
    expect(out.find((r) => r.id === 'b')!.content).toBe('Invite politely.');
  });

  it('deactivate removes target and extras', () => {
    const out = applyProposalToRules(rules, { action: 'deactivate', targetRuleId: 'a', mergeRuleIds: ['b'] });
    expect(out.map((r) => r.id)).toEqual(['c']);
  });

  it('never mutates the input', () => {
    const copy = JSON.parse(JSON.stringify(rules));
    applyProposalToRules(rules, { action: 'merge', targetRuleId: 'b', mergeRuleIds: ['c'], proposedRule: 'z' });
    expect(rules).toEqual(copy);
  });
});

describe('proposalTouchedRuleNames', () => {
  it('names target + merged rules', () => {
    expect(proposalTouchedRuleNames(rules, { action: 'merge', targetRuleId: 'b', mergeRuleIds: ['c'] })).toEqual(['Visit Push', 'Old Tone']);
    expect(proposalTouchedRuleNames(rules, { action: 'create' })).toEqual([]);
  });
});

describe('pickGuardCases', () => {
  const cand = (over: Partial<GuardCandidate>): GuardCandidate => ({
    messageId: 'm',
    conversationId: 'c',
    rulesUsed: ['Price Floor'],
    customerRepliedAfter: true,
    isInternational: false,
    ...over,
  });

  it('keeps replies that used a touched rule and got a customer reply, one per chat', () => {
    const out = pickGuardCases(
      [
        cand({ messageId: '1', conversationId: 'x' }),
        cand({ messageId: '2', conversationId: 'x' }),
        cand({ messageId: '3', conversationId: 'y', customerRepliedAfter: false }),
        cand({ messageId: '4', conversationId: 'z', rulesUsed: ['Visit Push'] }),
        cand({ messageId: '5', conversationId: 'w', rulesUsed: ['price floor '] }),
        cand({ messageId: '6', conversationId: 'v' }),
      ],
      { touchedRuleNames: ['Price Floor'], action: 'update', excludeMessageIds: new Set(['6']), limit: 20 },
    );
    expect(out.map((c) => c.messageId)).toEqual(['1', '5']);
  });

  it('R7: skips replies the one-call draft cannot reproduce (tools / photos)', () => {
    const out = pickGuardCases(
      [
        cand({ messageId: '1', conversationId: 'a', undraftable: 'used tools: search_products' }),
        cand({ messageId: '2', conversationId: 'b', undraftable: null }),
      ],
      { touchedRuleNames: ['Price Floor'], action: 'update', excludeMessageIds: new Set(), limit: 20 },
    );
    expect(out.map((c) => c.messageId)).toEqual(['2']);
  });

  it('create filters by audience and respects the limit', () => {
    const list = [
      cand({ messageId: '1', conversationId: 'a', isInternational: true }),
      cand({ messageId: '2', conversationId: 'b', isInternational: false }),
      cand({ messageId: '3', conversationId: 'c', isInternational: null }),
      cand({ messageId: '4', conversationId: 'd', isInternational: true }),
    ];
    const base = { touchedRuleNames: [], action: 'create', excludeMessageIds: new Set<string>() };
    expect(pickGuardCases(list, { ...base, audience: 'international', limit: 20 }).map((c) => c.messageId)).toEqual(['1', '4']);
    expect(pickGuardCases(list, { ...base, audience: 'domestic', limit: 20 }).map((c) => c.messageId)).toEqual(['2']);
    expect(pickGuardCases(list, { ...base, audience: 'all', limit: 2 }).map((c) => c.messageId)).toEqual(['1', '2']);
  });
});

describe('case budget', () => {
  it('caps at 30, fail first', () => {
    expect(replayCaseBudget(undefined)).toEqual({ fail: 10, guard: 20 });
    expect(replayCaseBudget(100)).toEqual({ fail: 10, guard: 20 });
    expect(replayCaseBudget(3)).toEqual({ fail: 3, guard: 0 });
    expect(guardBudgetAfterFails(REPLAY_MAX_CASES, 4)).toBe(20);
    expect(guardBudgetAfterFails(3, 1)).toBe(2);
    expect(guardBudgetAfterFails(3, 0)).toBe(3);
  });
});

describe('replaySinceDays', () => {
  it('defaults to 30 and caps at 90', () => {
    expect(replaySinceDays(undefined)).toBe(30);
    expect(replaySinceDays(0)).toBe(30);
    expect(replaySinceDays(120)).toBe(90);
    expect(replaySinceDays(60)).toBe(60);
  });
});

describe('undraftableReason', () => {
  it('flags tool rounds and photo sends, ignores CRM-only tools', () => {
    expect(undraftableReason({ decisionTrace: { toolsCalled: ['search_products', 'update_lead_info'] } }, 'hi')).toBe('used tools: search_products');
    expect(undraftableReason({ decisionTrace: { pipeline: { reply: { toolsCalled: ['share_marketing_material'] } } } }, 'hi')).toContain('share_marketing_material');
    expect(undraftableReason({ decisionTrace: { toolsCalled: ['update_lead_info', 'save_lead_memory'] } }, '{"message":"ji","images":[]}')).toBeNull();
    expect(undraftableReason({}, '{"message":"ye dekho","images":[{"url":"x"}]}')).toBe('sent photos');
    expect(undraftableReason({ mediaUrl: 'https://x/y.jpg' }, 'photo')).toBe('sent photos');
    expect(undraftableReason(null, 'plain text')).toBeNull();
  });
});

describe('summariseReplay', () => {
  it('counts fixed and regressed; errors count in totals only', () => {
    expect(
      summariseReplay([
        { kind: 'fail', verdict: 'fixed' },
        { kind: 'fail', verdict: 'still_wrong' },
        { kind: 'fail', verdict: 'error' },
        { kind: 'guard', verdict: 'ok' },
        { kind: 'guard', verdict: 'regressed' },
      ]),
    ).toEqual({
      failTotal: 3, failFixed: 1, guardTotal: 2, guardRegressed: 1, errors: 1,
      baselineFailFixed: 0, baselineGuardRegressed: 0, netFixed: 1, netRegressed: 1,
    });
  });

  it('R7: net effect is counted per case (proposal fixed what the baseline left wrong, broke what it kept fine)', () => {
    const s = summariseReplay([
      { kind: 'fail', verdict: 'fixed', baselineVerdict: 'fixed' }, // already fine without the proposal
      { kind: 'fail', verdict: 'fixed', baselineVerdict: 'still_wrong' },
      { kind: 'guard', verdict: 'regressed', baselineVerdict: 'regressed' }, // harness noise
      { kind: 'guard', verdict: 'regressed', baselineVerdict: 'ok' },
      { kind: 'guard', verdict: 'ok', baselineVerdict: 'regressed' },
    ]);
    expect(s).toMatchObject({ failFixed: 2, baselineFailFixed: 1, netFixed: 1, guardRegressed: 2, baselineGuardRegressed: 2, netRegressed: 1 });
  });

  it('R7: different regressions do not cancel out, and a missing baseline is neutral', () => {
    // Proposal breaks A, B, C; baseline breaks D, E, F: the aggregate difference is 0, the proposal's effect is 3.
    const s = summariseReplay([
      { kind: 'guard', verdict: 'regressed', baselineVerdict: 'ok' },
      { kind: 'guard', verdict: 'regressed', baselineVerdict: 'ok' },
      { kind: 'guard', verdict: 'regressed', baselineVerdict: 'ok' },
      { kind: 'guard', verdict: 'ok', baselineVerdict: 'regressed' },
      { kind: 'guard', verdict: 'ok', baselineVerdict: 'regressed' },
      { kind: 'guard', verdict: 'ok', baselineVerdict: 'regressed' },
      // Fixes two cases the baseline never "fixed"; the baseline fixed two others the proposal did not.
      { kind: 'fail', verdict: 'fixed', baselineVerdict: 'still_wrong' },
      { kind: 'fail', verdict: 'fixed' }, // no baseline draft (older row): counts at face value
      { kind: 'fail', verdict: 'still_wrong', baselineVerdict: 'fixed' },
      { kind: 'fail', verdict: 'still_wrong', baselineVerdict: 'fixed' },
      { kind: 'guard', verdict: 'regressed', baselineVerdict: 'error' }, // baseline call failed: face value
    ]);
    expect(s).toMatchObject({ guardRegressed: 4, baselineGuardRegressed: 3, netRegressed: 4, failFixed: 2, baselineFailFixed: 2, netFixed: 2 });
  });

  it('fixed needs the mistake gone and the rules judge to pass', () => {
    expect(failCaseVerdict(false, true)).toBe('fixed');
    expect(failCaseVerdict(false, false)).toBe('still_wrong');
    expect(failCaseVerdict(true, true)).toBe('still_wrong');
  });
});

describe('replayCalibration', () => {
  const guard = (baselineVerdict: 'ok' | 'regressed' | 'error' | undefined) => ({ kind: 'guard' as const, baselineVerdict });
  it('allows ~10 % baseline regressions (2 of 20, 1 of 5, 0 of 0)', () => {
    expect(replayCalibrationAllowance(20)).toBe(2);
    expect(replayCalibrationAllowance(5)).toBe(1);
    expect(replayCalibrationAllowance(0)).toBe(0);
  });
  it('is calibrated at or under the allowance and not above it', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => guard(i < 2 ? 'regressed' : 'ok'));
    expect(replayCalibration({ guardTotal: 20, baselineGuardRegressed: 2 }, twenty).calibrated).toBe(true);
    const r = replayCalibration({ guardTotal: 20, baselineGuardRegressed: 3 }, twenty);
    expect(r.calibrated).toBe(false);
    expect(r.reason).toContain('3 of 20');
  });
  it('no guard cases → nothing to calibrate; no baseline drafts → not calibrated', () => {
    expect(replayCalibration({ guardTotal: 0, baselineGuardRegressed: 0 }, [{ kind: 'fail' }])).toEqual({ calibrated: true, reason: null });
    expect(replayCalibration({ guardTotal: 2, baselineGuardRegressed: 0 }, [guard(undefined), guard('error')]).calibrated).toBe(false);
  });
});

describe('prompt pieces', () => {
  it('reads the message out of stored AI JSON', () => {
    expect(messageText('{"message":"Namaste ji","images":[]}')).toBe('Namaste ji');
    expect(messageText('plain text')).toBe('plain text');
    expect(messageText('{broken')).toBe('{broken');
  });

  it('maps senders to roles and adds voice transcripts', () => {
    expect(
      replayChatMessages([
        { senderType: 'customer', content: '[Audio]', transcript: 'rate kya hai' },
        { senderType: 'user', content: '{"message":"Ji batata hu"}' },
      ]),
    ).toEqual([
      { role: 'user', content: '[Voice note transcript]: "rate kya hai"' },
      { role: 'assistant', content: 'Ji batata hu' },
    ]);
  });

  it('builds a prompt with both rule blocks and the country line', () => {
    const p = buildReplayPrompt({
      agentName: 'Palak',
      companyName: 'Stone Expert',
      customerCountryLine: 'Customer country: India (system verified, domestic customer — do not re-derive from phone number)',
      alwaysOnRules: [{ ruleName: 'Language', content: 'Mirror the customer.' }],
      turnRules: [{ ruleName: 'Price Floor', content: 'Never go below floor.' }],
    });
    expect(p).toContain('You are Palak.');
    expect(p).toContain('[RULES]\nLanguage: Mirror the customer.');
    expect(p).toContain('[RULES (THIS TURN)]\nPrice Floor: Never go below floor.');
    expect(p).toContain('Customer country: India');
    expect(p).not.toContain('Persona:');
  });

  it('R7: carries the customer type, known context and offer block the live turn had', () => {
    const p = buildReplayPrompt({
      agentName: 'Palak',
      customerName: 'Rahul',
      customerTypeLabel: 'Builder',
      knownContextBlock: '[WHAT WE ALREADY KNOW ABOUT THIS CUSTOMER — never ask for these again]\nKnown: City: Jaipur\n',
      activeOfferBlock: '[ACTIVE OFFER]\nDiwali granite offer',
      alwaysOnRules: [],
      turnRules: [],
    });
    expect(p).toContain('[CUSTOMER METADATA]\nName: Rahul\nCustomer type: Builder');
    expect(p).toContain('Known: City: Jaipur');
    expect(p).toContain('[ACTIVE OFFER]');
    expect(p.indexOf('[WHAT WE ALREADY KNOW')).toBeLessThan(p.indexOf('[ACTIVE OFFER]'));
  });
});
