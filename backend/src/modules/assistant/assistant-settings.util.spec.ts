import {
  changedWatchFields,
  cleanCopilotRules,
  defaultPrepHour,
  mergeWatchSettings,
  parseWatchSettingsPatch,
  resolveAssistantSettings,
  watchMetaAfter,
  WatchSettingsError,
} from './assistant-settings.util.js';

describe('assistant-settings.util', () => {
  describe('resolveAssistantSettings', () => {
    it('fills every default (spec §3.11 + addendum C)', () => {
      const s = resolveAssistantSettings(undefined);
      expect(s).toMatchObject({
        enabled: true,
        dailyInterjections: 3,
        coachPrecompute: 'signals_while_open',
        callSummary: true,
        quoteMode: 'draft_and_send',
        assistantDailyUsd: 2.5,
        memberDailyBudgetUsd: 0.4,
        leadMemoryWrites: false,
        memberMemoryEdit: true,
        directiveReports: true,
        directiveRestate: true,
        segmentRefresh: true,
        ownerSeesMemberMemory: true,
        copilotRules: [],
      });
      expect(s.handoffUrgentAfterMin).toBe(s.hotReplyMinutes);
      expect(s.nightlyPrep).toEqual({ enabled: true, hour: defaultPrepHour(s.startHour) });
      expect(Object.values(s.nudges).every(Boolean)).toBe(true);
      expect(Object.keys(s.nudges)).toHaveLength(6);
    });

    it('keeps saved values and drops garbage', () => {
      const s = resolveAssistantSettings({
        startHour: 1,
        quoteMode: 'nope',
        coachPrecompute: 'off',
        dailyInterjections: 9,
        memberDailyBudgetUsd: -3,
        nudges: { going_cold: false, junk: true },
        copilotRules: ['  Reply  in Hinglish ', 'reply in hinglish', '', 42],
        unknownKey: 1,
      });
      expect(s.quoteMode).toBe('draft_and_send');
      expect(s.coachPrecompute).toBe('off');
      expect(s.dailyInterjections).toBe(5);
      expect(s.memberDailyBudgetUsd).toBe(0.4);
      expect(s.nudges.going_cold).toBe(false);
      expect((s.nudges as Record<string, boolean>).junk).toBeUndefined();
      expect(s.copilotRules).toEqual(['Reply in Hinglish']);
      expect(s.nightlyPrep.hour).toBe(23); // 1 - 2 wraps past midnight
      expect((s as Record<string, unknown>).unknownKey).toBeUndefined();
    });
  });

  describe('parseWatchSettingsPatch', () => {
    it('drops undefined and unknown keys, accepts numeric strings', () => {
      expect(parseWatchSettingsPatch({ enabled: undefined, startHour: '9', foo: 1 })).toEqual({ startHour: 9 });
    });

    it('throws on wrong types and ranges', () => {
      expect(() => parseWatchSettingsPatch({ dailyInterjections: 6 })).toThrow(WatchSettingsError);
      expect(() => parseWatchSettingsPatch({ quoteMode: 'always' })).toThrow(WatchSettingsError);
      expect(() => parseWatchSettingsPatch({ nudges: { bogus: true } })).toThrow(WatchSettingsError);
      expect(() => parseWatchSettingsPatch({ copilotRules: Array(11).fill('x') })).toThrow(WatchSettingsError);
      expect(() => parseWatchSettingsPatch({ copilotRules: ['x'.repeat(241)] })).toThrow(WatchSettingsError);
      expect(() => parseWatchSettingsPatch({ leadMemoryWrites: 'yes' })).toThrow(WatchSettingsError);
      expect(() => parseWatchSettingsPatch({ nightlyPrep: { hour: 24 } })).toThrow(WatchSettingsError);
      expect(() => parseWatchSettingsPatch({ memberDailyBudgetUsd: 1001 })).toThrow(WatchSettingsError);
    });

    it('keeps partial nudges and nightlyPrep', () => {
      expect(parseWatchSettingsPatch({ nudges: { going_cold: false }, nightlyPrep: { hour: 6 } })).toEqual({
        nudges: { going_cold: false },
        nightlyPrep: { hour: 6 },
      });
    });
  });

  describe('mergeWatchSettings (definedOnly)', () => {
    const saved = {
      enabled: true,
      hotReplyMinutes: 20,
      nudges: { handoff: true, going_cold: false },
      nightlyPrep: { enabled: true, hour: 7 },
      copilotRules: ['a', 'b'],
      futureKey: 'kept',
    };

    it('never wipes fields left out of the patch', () => {
      const next = mergeWatchSettings(saved, { quoteMode: 'draft', enabled: undefined } as never);
      expect(next).toMatchObject({ enabled: true, hotReplyMinutes: 20, quoteMode: 'draft', futureKey: 'kept' });
      expect(next.copilotRules).toEqual(['a', 'b']);
    });

    it('merges nudges and nightlyPrep by key, replaces copilotRules', () => {
      const next = mergeWatchSettings(saved, {
        nudges: { buying_signal: false },
        nightlyPrep: { hour: 5 },
        copilotRules: ['c'],
      });
      expect(next.nudges).toEqual({ handoff: true, going_cold: false, buying_signal: false });
      expect(next.nightlyPrep).toEqual({ enabled: true, hour: 5 });
      expect(next.copilotRules).toEqual(['c']);
    });
  });

  it('changedWatchFields + watchMetaAfter record provenance per field', () => {
    const before = resolveAssistantSettings({});
    const after = resolveAssistantSettings({ quoteMode: 'off', nudges: { going_cold: false } });
    const fields = changedWatchFields(before, after);
    expect(fields).toEqual(['quoteMode', 'nudges']);
    const meta = watchMetaAfter({ enabled: { byUserId: 'u0', at: 't0' }, junk: 1 }, fields, 'u1', 't1');
    expect(meta).toEqual({
      enabled: { byUserId: 'u0', at: 't0' },
      quoteMode: { byUserId: 'u1', at: 't1' },
      nudges: { byUserId: 'u1', at: 't1' },
    });
  });

  it('cleanCopilotRules caps at 10 and 240 chars', () => {
    const rules = cleanCopilotRules(Array.from({ length: 12 }, (_, i) => `rule ${i} ${'x'.repeat(300)}`));
    expect(rules).toHaveLength(10);
    expect(rules.every((r) => r.length <= 240)).toBe(true);
  });
});
