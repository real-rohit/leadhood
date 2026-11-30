import {
  approvalDecision,
  csvCell,
  isChatterText,
  resolveFixbotControl,
  resolveSupportDeskSettings,
  SUPPORT_REQUESTS_CSV_HEADER,
  supportRequestsCsv,
  supportResultLimits,
  supportRuleIndex,
  appliedRulesKey,
  appliedRulesLine,
  unwrapDirectToolCall,
  proposeCorrectionNote,
  findDuplicateEscalation,
  titleSimilarity,
  decisionAllowed,
  detectMessageLang,
  needsNoQuestionLine,
} from './support-desk.util.js';
import { compactForModel } from '../assistant/assistant-tools.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';

const ORG = '238a3f44-07f2-4ae6-9ff9-79faa14f0271';

describe('support desk util', () => {
  it('joins a repeated escalation instead of raising a second one', () => {
    const open = [
      { id: 'a', title: 'Signup leads get no welcome message and no follow-up chain starts' },
      { id: 'b', title: 'New AI (brain v3) needs price-objection handoff lesson for THE RAIKON chat' },
    ];
    // The two posts the approval group got on 2026-11-25, 7 minutes apart.
    expect(findDuplicateEscalation('New signups and some leads get no first bot message; follow-up chain never starts', open)?.id).toBe('a');
    expect(findDuplicateEscalation('Product photos not showing in catalogue share link', open)).toBeNull();
    expect(findDuplicateEscalation('Signup leads', [])).toBeNull();
    expect(titleSimilarity('', 'x')).toBe(0);
  });

  it('reads "done" replies and allows done while FixBot works on it', () => {
    expect(approvalDecision('done')).toBe('done');
    expect(approvalDecision('ho gaya')).toBe('done');
    expect(approvalDecision('done?')).toBeNull();
    expect(decisionAllowed('awaiting_approval', 'done')).toBe(true);
    expect(decisionAllowed('fixing', 'done')).toBe(true);
    expect(decisionAllowed('fixing', 'approve')).toBe(false);
    expect(decisionAllowed('fixed', 'done')).toBe(false);
    expect(decisionAllowed('researching', 'reject')).toBe(true);
  });

  it('reads YES / NO replies in the approval group', () => {
    expect(approvalDecision('YES')).toBe('approve');
    expect(approvalDecision('haan')).toBe('approve');
    expect(approvalDecision('yes, but keep the old button')).toBe('approve');
    expect(approvalDecision('✅')).toBe('approve');
    expect(approvalDecision('no')).toBe('reject');
    expect(approvalDecision('nahi')).toBe('reject');
    expect(approvalDecision('isme risk kya hai?')).toBeNull();
    expect(approvalDecision('naya option kab tak?')).toBeNull();
    expect(approvalDecision('yeh kaun karega')).toBeNull();
    expect(approvalDecision('ha, lekin risk kya hai?')).toBeNull();
    expect(approvalDecision('kitna time lagega iska fix karne me, aur kaun se screens badlenge')).toBeNull();
  });

  it('skips the instant reply only for chatter', () => {
    expect(isChatterText('ok')).toBe(true);
    expect(isChatterText('Thanks!')).toBe(true);
    expect(isChatterText('👍')).toBe(true);
    expect(isChatterText('bot reply nahi kar raha customer ko')).toBe(false);
    expect(isChatterText('price list 2024 nahi aa rahi')).toBe(false);
  });

  it('cleans settings and controls', () => {
    expect(resolveSupportDeskSettings({ approvalGroupId: 'x', fixGroupId: ORG, approverUserIds: [ORG, ORG, 'bad'], supportPaused: true })).toEqual({
      approvalGroupId: null,
      fixGroupId: ORG,
      approverUserIds: [ORG],
      approverPhones: [],
      approvalDmPhones: [],
      supportPaused: true,
      botReviewGroupIds: [],
      botReviewWorkspaces: {},
    });
    expect(resolveFixbotControl({ paused: true, stopJobIds: ['20261120-101010', 'bad id!'] }).stopJobIds).toEqual(['20261120-101010']);
  });

  it('a support group needs its workspace and listens to everyone', () => {
    const on = resolveGroupActionConfig({ type: 'provide_support', supportOrgId: ORG.toUpperCase() });
    expect(on.type).toBe('provide_support');
    expect(on.supportOrgId).toBe(ORG);
    expect(on.listenToAll).toBe(true);
    expect(resolveGroupActionConfig({ type: 'provide_support' }).type).toBe('none');
    expect(resolveGroupActionConfig({ type: 'fill_form', formId: 'f', supportOrgId: ORG }).supportOrgId).toBeNull();
  });

  it('builds the Requests CSV: BOM, header, escaping and formula guard', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell('-5')).toBe('-5');
    const csv = supportRequestsCsv([
      {
        id: 'r1', createdAt: '2026-11-20T08:45:02.289Z', tenantName: 'Leadhood', supportGroupName: null, reporterName: null,
        reporterPhone: '919799068266', title: 'CSV export, please', summary: 'सूची डाउनलोड', userImpact: null, priority: 'low',
        status: 'awaiting_approval', decidedByName: null, decidedVia: null, decidedAt: null, decisionNote: null, fixedAt: null, fixResult: null,
      },
    ]);
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0].split(',')).toHaveLength(SUPPORT_REQUESTS_CSV_HEADER.length);
    expect(lines[1]).toBe('r1,2026-11-20T08:45:02.289Z,Leadhood,,,919799068266,"CSV export, please",सूची डाउनलोड,,low,awaiting approval,,,,,,');
    expect(supportRequestsCsv([]).slice(1).trimEnd().split('\r\n')).toHaveLength(1);
  });
});

describe('support AI tool results', () => {
  it('lists every active rule as an index, not 12 rules cut short', () => {
    const rules = Array.from({ length: 50 }, (_, i) => ({
      id: `r${i}`,
      ruleName: `Rule ${i}`,
      content: 'x'.repeat(3000),
      priority: 100 - i,
      isActive: i < 48,
      isCoreRule: i === 0,
      audience: 'all',
    }));
    const idx = supportRuleIndex(rules) as any;
    expect(idx.activeRules).toBe(48);
    expect(idx.switchedOffRules).toBe(2);
    expect(idx.rules).toHaveLength(48);
    expect(idx.rules[0]).toMatchObject({ id: 'r0', name: 'Rule 0', alwaysOn: true, chars: 3000 });
    expect(idx.rules[0].audience).toBeUndefined();
    expect(idx.note).toContain('get_ai_rule');
    const lim = supportResultLimits('list_ai_behavior_rules');
    const text = compactForModel(idx, lim.maxChars, 'list_ai_behavior_rules', lim);
    expect(text).not.toContain('"truncated"');
    expect(text).toContain('Rule 47');
  });

  it('a search hit (few rules) comes with whole texts', () => {
    const idx = supportRuleIndex([{ id: 'a', ruleName: 'Qualify', content: 'q'.repeat(2834), isActive: true }]) as any;
    expect(idx.rules[0].text).toHaveLength(2834);
    expect(idx.rules[0].starts).toBeUndefined();
  });

  it('remembers applied rule changes for undo', () => {
    expect(appliedRulesLine([])).toBe('');
    const line = appliedRulesLine([JSON.stringify({ reviewId: 'r-1', ruleName: 'Free trial', at: '2026-11-23T20:27' }), 'bad']);
    expect(line).toContain('decide_rule_change undo');
    expect(line).toContain('- Free trial (reviewId r-1, applied 2026-11-23T20:27)');
    expect(appliedRulesKey('g1')).toBe('sd:applied-rules:g1');
  });

  it('reads a whole rule, keeps other tools short', () => {
    const rule = { id: 'r1', ruleName: 'Product Photos', content: 'y'.repeat(7990) };
    const lim = supportResultLimits('get_ai_rule');
    expect(compactForModel(rule, lim.maxChars, 'get_ai_rule', lim)).toContain('y'.repeat(7990));
    const other = supportResultLimits('list_leads');
    expect(compactForModel(rule, other.maxChars, 'list_leads', other)).not.toContain('y'.repeat(301));
  });
});

describe('weakestSender', () => {
  const { weakestSender } = require('./support-desk.util.js') as typeof import('./support-desk.util.js');
  const owner = { id: 'o', role: 'owner' };
  const agent = { id: 'a', role: 'agent' };
  it('keeps the last sender when alone', () => expect(weakestSender([owner], owner)).toBe(owner));
  it('a member writing before an owner does not get owner rights', () => expect(weakestSender([agent, owner], owner)).toBe(agent));
  it('a non-member in the batch means look-only', () => expect(weakestSender([null, owner], owner)).toBeNull());
  it('no last member means look-only', () => expect(weakestSender([owner], null)).toBeNull());
  it('an unknown role counts as the lowest', () => expect(weakestSender([{ id: 'x', role: 'viewer' }, owner], owner)?.id).toBe('x'));
});

describe('unwrapDirectToolCall', () => {
  const direct = ['find_tools', 'run_tool', 'propose_brain_correction', 'decide_learning_change'];
  it('unwraps a direct tool wrapped in run_tool (args object)', () => {
    expect(unwrapDirectToolCall({ name: 'propose_brain_correction', args: { messageId: 'm1', rightAnswer: 'say we are manufacturers' } }, direct)).toEqual({
      name: 'propose_brain_correction',
      args: { messageId: 'm1', rightAnswer: 'say we are manufacturers' },
    });
  });
  it('takes top-level keys when args is missing', () => {
    expect(unwrapDirectToolCall({ name: 'decide_learning_change', candidateId: 'c1', decision: 'approve' }, direct)).toEqual({
      name: 'decide_learning_change',
      args: { candidateId: 'c1', decision: 'approve' },
    });
  });
  it('leaves workspace tools and run_tool / find_tools alone', () => {
    expect(unwrapDirectToolCall({ name: 'get_ai_decision_trace', args: {} }, direct)).toBeNull();
    expect(unwrapDirectToolCall({ name: 'run_tool', args: {} }, direct)).toBeNull();
    expect(unwrapDirectToolCall({ name: 'find_tools' }, direct)).toBeNull();
    expect(unwrapDirectToolCall({}, direct)).toBeNull();
  });
});

describe('proposeCorrectionNote', () => {
  it('only says the lesson was posted when one was made', () => {
    expect(proposeCorrectionNote('created')).toContain('already posted');
    expect(proposeCorrectionNote('learning_off')).toContain('No lesson was made');
    expect(proposeCorrectionNote('learning_off')).not.toContain('already posted in the group (with who approves)');
    expect(proposeCorrectionNote('already_pending')).toContain('No new lesson');
    expect(proposeCorrectionNote(undefined)).toContain('could not be made');
  });
});

describe('approval copies in personal chats', () => {
  const { sentGroupPosts, approvalDmPhoneFor, resolveSupportDeskSettings: resolve } = require('./support-desk.util.js');

  it('keeps up to 5 clean numbers and matches on the last 10 digits', () => {
    const s = resolve({ approvalDmPhones: ['+91 97990 68266', 'x', '919799068266', '1', '2', '3', '4', '5', '6', '7'].map((x, i) => (i > 3 ? `91999999999${i}` : x)) });
    expect(s.approvalDmPhones[0]).toBe('919799068266');
    expect(s.approvalDmPhones.length).toBeLessThanOrEqual(5);
    expect(approvalDmPhoneFor(s, '919799068266@s.whatsapp.net')).toBe('919799068266');
    expect(approvalDmPhoneFor(s, '9799068266')).toBe('919799068266');
    expect(approvalDmPhoneFor(s, '919257046210')).toBeNull();
    expect(resolve({}).approvalDmPhones).toEqual([]);
  });

  it('reads API posts (send.message) into groups, with captions and the quoted post', () => {
    const posts = sentGroupPosts({
      event: 'send.message',
      data: { key: { id: 'ABC12345', fromMe: true, remoteJid: '1203@g.us' }, message: { conversation: '🆕 New request' } },
    });
    expect(posts).toEqual([{ groupJid: '1203@g.us', messageId: 'ABC12345', text: '🆕 New request', type: 'text', quotedId: null }]);
    const reply = sentGroupPosts({
      event: 'send.message',
      data: { key: { id: 'DEF12345', remoteJid: '1203@g.us' }, message: { extendedTextMessage: { text: 'Approved', contextInfo: { stanzaId: 'ABC12345' } } } },
    });
    expect(reply[0].quotedId).toBe('ABC12345');
    const video = sentGroupPosts({ event: 'send.message', data: { key: { id: 'V1234567', remoteJid: '1203@g.us' }, message: { videoMessage: { caption: 'Fix video' } } } });
    expect(video[0]).toMatchObject({ type: 'video', text: 'Fix video' });
    // a person typing on the phone (messages.upsert) and 1:1 chats are not copied
    expect(sentGroupPosts({ event: 'messages.upsert', data: { key: { id: 'X1234567', remoteJid: '1203@g.us' }, message: { conversation: 'hi' } } })).toEqual([]);
    expect(sentGroupPosts({ event: 'send.message', data: { key: { id: 'Y1234567', remoteJid: '91979@s.whatsapp.net' }, message: { conversation: 'hi' } } })).toEqual([]);
  });
});


describe('needsNoQuestionLine', () => {
  it('answers after a 👀 when the AI chose NO_REPLY or said nothing', () => {
    expect(needsNoQuestionLine('NO_REPLY', false, true)).toBe(true);
    expect(needsNoQuestionLine('  no_reply \n', false, true)).toBe(true);
    expect(needsNoQuestionLine('', false, true)).toBe(true);
  });
  it('stays quiet when nobody got the 👀 (ok / thanks) or the turn failed', () => {
    expect(needsNoQuestionLine('NO_REPLY', false, false)).toBe(false);
    expect(needsNoQuestionLine('NO_REPLY', true, true)).toBe(false);
  });
  it('never replaces a real answer', () => {
    expect(needsNoQuestionLine('Settings → Quick notes me jaayein.', false, true)).toBe(false);
  });
});

describe('detectMessageLang', () => {
  it('Devanagari is Hindi', () => {
    expect(detectMessageLang('मेरा व्हाट्सएप कनेक्ट नहीं हो रहा')).toBe('hindi');
  });
  it('Hindi words in English letters are Hinglish', () => {
    expect(detectMessageLang('bhai quick notes me 2 option add kr do')).toBe('hinglish');
    expect(detectMessageLang('Same hi h')).toBe('hinglish');
    expect(detectMessageLang('whatsapp disconnect hai, connect karna hai')).toBe('hinglish');
  });
  it('plain English stays English, even with words like "the", "sir", "me", "to"', () => {
    expect(detectMessageLang('testing this message')).toBe('english');
    expect(detectMessageLang('Sir please send me the report to check')).toBe('english');
    expect(detectMessageLang('We need two more quick follow-up notes')).toBe('english');
  });
  it('no letters (photo, emoji, number) keeps the group language', () => {
    expect(detectMessageLang('')).toBeNull();
    expect(detectMessageLang('👍 9876543210')).toBeNull();
  });
});
