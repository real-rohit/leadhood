import { normalizeTaskEngineSettings } from '../task-engine-settings.service.js';
import {
  attachmentAllowed,
  canAskFrom,
  nextThreadStep,
  routeInquiry,
  routeQuestion,
  shouldAutoClose,
  statusAfterMessage,
  type ReceiverPeople,
} from './questions.util.js';

const people = (over: Partial<ReceiverPeople> = {}): ReceiverPeople => ({
  assignerId: 'giver',
  pcIds: ['pc'],
  ownerIds: ['owner'],
  activeIds: new Set(['giver', 'pc', 'owner', 'w1', 'w2', 'plant']),
  ...over,
});
const q = (questions: object = {}) =>
  normalizeTaskEngineSettings({ questions }).questions;

describe('questions settings', () => {
  it('defaults: route only, giver → PC → owner, all three channels', () => {
    const d = q();
    expect(d.askModes).toEqual(['route']);
    expect(d.routeOrder.map((r) => r.kind)).toEqual([
      'assigner',
      'pc',
      'owner',
    ]);
    expect(d.askChannels).toEqual(['app', 'web', 'whatsapp']);
  });

  it('keeps any mix the owner picks and never leaves no way to ask', () => {
    expect(q({ askModes: ['pick', 'route'] }).askModes).toEqual([
      'route',
      'pick',
    ]);
    expect(q({ askModes: [] }).askModes).toEqual(['route']);
    expect(q({ askChannels: ['whatsapp'] }).askChannels).toEqual(['whatsapp']);
    expect(q({ askChannels: [] }).askChannels).toEqual([]);
  });

  it('drops bad receivers; assigner is not allowed for inquiries', () => {
    const s = q({
      routeOrder: [
        { kind: 'x' },
        { kind: 'users', userIds: [] },
        { kind: 'owner' },
      ],
      inquiryTargets: [{ kind: 'assigner' }, { kind: 'pc' }],
    });
    expect(s.routeOrder).toEqual([{ kind: 'owner' }]);
    expect(s.inquiryTargets).toEqual([{ kind: 'pc' }]);
  });
});

describe('routeQuestion', () => {
  it('route: first level reachable, rest and fallback follow', () => {
    const r = routeQuestion(q(), people(), 'w1', null, null);
    expect(r.routedTo).toEqual(['giver']);
    expect(r.fallbackChain).toEqual([['pc'], ['owner']]);
  });

  it('skips the asker and people who are not reachable', () => {
    const r = routeQuestion(
      q(),
      people({ activeIds: new Set(['pc', 'owner', 'w1']) }),
      'w1',
      null,
      null,
    );
    expect(r.routedTo).toEqual(['pc']);
    const own = routeQuestion(
      q(),
      people({ assignerId: 'w1' }),
      'w1',
      null,
      null,
    );
    expect(own.routedTo).toEqual(['pc']);
  });

  it('nobody in the route → owners; nobody at all → error', () => {
    const s = q({ routeOrder: [{ kind: 'users', userIds: ['gone'] }] });
    expect(routeQuestion(s, people(), 'w1', null, null).routedTo).toEqual([
      'owner',
    ]);
    expect(() =>
      routeQuestion(s, people({ ownerIds: [] }), 'w1', null, null),
    ).toThrow(/Nobody is available/);
  });

  it('pick needs pick mode and an allowed person', () => {
    expect(() =>
      routeQuestion(q(), people(), 'w1', 'pc', { role: 'member', isPc: true }),
    ).toThrow(/cannot send/);
    const s = q({ askModes: ['route', 'pick'] });
    expect(
      routeQuestion(s, people(), 'w1', 'pc', { role: 'member', isPc: true })
        .routedTo,
    ).toEqual(['pc']);
    expect(() =>
      routeQuestion(s, people(), 'w1', 'w2', { role: 'member', isPc: false }),
    ).toThrow(/cannot send/);
    expect(() => routeQuestion(s, people(), 'w1', 'w1', null)).toThrow(
      /yourself/,
    );
  });

  it('pickFrom: anyone, named people, roles', () => {
    const any = q({ askModes: ['pick'], pickFrom: { anyone: true } });
    expect(
      routeQuestion(any, people(), 'w1', 'w2', { role: 'member', isPc: false })
        .routedTo,
    ).toEqual(['w2']);
    const named = q({
      askModes: ['pick'],
      pickFrom: { roles: [], userIds: ['plant'] },
    });
    expect(
      routeQuestion(named, people(), 'w1', 'plant', {
        role: 'member',
        isPc: false,
      }).routedTo,
    ).toEqual(['plant']);
  });

  it('pick only (route off) refuses an automatic route', () => {
    expect(() =>
      routeQuestion(q({ askModes: ['pick'] }), people(), 'w1', null, null),
    ).toThrow(/choose who/);
  });
});

describe('routeInquiry', () => {
  const two = { inquiryTargets: [{ kind: 'owner' }, { kind: 'pc' }] };

  it('all at once', () => {
    expect(routeInquiry(q(two), people(), 'w1', null).routedTo).toEqual([
      'owner',
      'pc',
    ]);
  });

  it('worker picks one of the targets', () => {
    const s = q({ ...two, inquiryDelivery: 'worker_picks' });
    expect(routeInquiry(s, people(), 'w1', 'pc').routedTo).toEqual(['pc']);
    expect(() => routeInquiry(s, people(), 'w1', null)).toThrow(/Choose/);
    expect(() => routeInquiry(s, people(), 'w1', 'w2')).toThrow(/cannot send/);
  });

  it('first, then next', () => {
    const r = routeInquiry(
      q({ ...two, inquiryDelivery: 'sequence' }),
      people(),
      'w1',
      null,
    );
    expect(r.routedTo).toEqual(['owner']);
    expect(r.fallbackChain).toEqual([['pc']]);
  });

  it('off', () => {
    expect(() =>
      routeInquiry(q({ allowGeneralInquiry: false }), people(), 'w1', null),
    ).toThrow(/switched off/);
  });
});

describe('channels, attachments, status', () => {
  it('asks only from the channels the owner turned on', () => {
    const s = q({ askChannels: ['app'] });
    expect(canAskFrom(s, 'app')).toBe(true);
    expect(canAskFrom(s, 'whatsapp')).toBe(false);
    expect(canAskFrom(q({ enabled: false }), 'app')).toBe(false);
  });

  it('photo and voice follow their own switch', () => {
    const s = q({ allowVoice: false });
    expect(attachmentAllowed(s, 'photo')).toBe(true);
    expect(attachmentAllowed(s, 'voice')).toBe(false);
    expect(attachmentAllowed(s, null)).toBe(true);
  });

  it('answer → answered, opener again → open, closed stays closed', () => {
    expect(statusAfterMessage('open', 'pc', 'w1')).toBe('answered');
    expect(statusAfterMessage('answered', 'w1', 'w1')).toBe('open');
    expect(statusAfterMessage('closed', 'w1', 'w1')).toBe('closed');
  });
});

describe('nextThreadStep / shouldAutoClose', () => {
  const t0 = new Date('2026-10-23T00:00:00Z');
  const hrs = (h: number) => new Date(t0.getTime() + h * 3_600_000);
  const base = {
    status: 'open' as const,
    lastMessageAt: t0,
    answerWithinHours: 4,
    escalationLevel: 0,
    remindedAt: null,
  };

  it('waits, reminds, then moves up one level at a time', () => {
    expect(nextThreadStep(base, 2, hrs(3))).toBe('none');
    expect(nextThreadStep(base, 2, hrs(4))).toBe('remind');
    const reminded = { ...base, remindedAt: hrs(4) };
    expect(nextThreadStep(reminded, 2, hrs(7))).toBe('none');
    expect(nextThreadStep(reminded, 2, hrs(8))).toBe('move_on');
    expect(
      nextThreadStep({ ...reminded, escalationLevel: 2 }, 2, hrs(20)),
    ).toBe('none');
    expect(nextThreadStep({ ...base, status: 'answered' }, 2, hrs(50))).toBe(
      'none',
    );
  });

  it('auto-closes after the owner’s days; 0 = never', () => {
    const s = q({ autoCloseAfterDays: 7 });
    expect(shouldAutoClose(s, t0, hrs(24 * 6))).toBe(false);
    expect(shouldAutoClose(s, t0, hrs(24 * 7))).toBe(true);
    expect(shouldAutoClose(s, null, hrs(24 * 30))).toBe(false);
    expect(
      shouldAutoClose(q({ autoCloseAfterDays: 0 }), t0, hrs(24 * 30)),
    ).toBe(false);
  });
});
