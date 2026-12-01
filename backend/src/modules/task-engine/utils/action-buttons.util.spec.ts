import {
  baseTokens,
  buttonAudienceCovers,
  buttonOnPlace,
  cleanButton,
  fillValueMap,
  unknownTokens,
} from './action-buttons.util';

describe('cleanButton', () => {
  it('cleans a full button and fills defaults', () => {
    const { button, errors } = cleanButton({
      label: '  Gaadi aayi ',
      icon: 'truck',
      places: ['tasks', { place: 'records', chainId: 'c1' }, { place: 'tasks' }],
      actions: [
        { type: 'quick_entry', formId: 'f1', answers: { time: '{{now}}', by: '{{me}}', junk: {} } },
        { type: 'notify', text: 'Gaadi aayi {{time}}', whatsappGroupId: 'g1' },
      ],
    });
    expect(errors).toEqual([]);
    expect(button.label).toBe('Gaadi aayi');
    expect(button.places).toEqual([{ place: 'tasks' }, { place: 'records', chainId: 'c1' }]);
    expect(button.actions[0]).toEqual({
      type: 'quick_entry',
      formId: 'f1',
      answers: { time: '{{now}}', by: '{{me}}' },
    });
    expect(button.actions[1]).toMatchObject({ channels: ['inapp'], userIds: [] });
    expect(button.active).toBe(true);
  });

  it('lists every problem at once', () => {
    const { errors } = cleanButton({
      label: '',
      icon: 'rocket',
      places: ['moon'],
      actions: [{ type: 'open_link', url: 'http://x' }, { type: 'fly' }],
    });
    expect(errors.join('\n')).toMatch(/label is required/);
    expect(errors.join('\n')).toMatch(/Unknown icon/);
    expect(errors.join('\n')).toMatch(/Unknown place "moon"/);
    expect(errors.join('\n')).toMatch(/https/);
    expect(errors.join('\n')).toMatch(/unknown type "fly"/);
  });

  it('changes only what is sent on top of the saved button', () => {
    const saved = cleanButton({
      label: 'Naya order',
      places: ['tasks'],
      actions: [{ type: 'start_chain', chainId: 'c1' }],
    }).button;
    const { button, errors } = cleanButton({ label: 'New order', color: 'green' }, saved);
    expect(errors).toEqual([]);
    expect(button).toMatchObject({ label: 'New order', color: 'green', places: [{ place: 'tasks' }] });
    expect(button.actions[0]).toMatchObject({ type: 'start_chain', chainId: 'c1' });
  });

  it('caps actions at three', () => {
    const a = { type: 'open_page', page: 'tasks' };
    const { button, errors } = cleanButton({ label: 'x', places: ['home'], actions: [a, a, a, a] });
    expect(button.actions).toHaveLength(3);
    expect(errors[0]).toMatch(/At most 3/);
  });
});

describe('who and where', () => {
  const person = { userId: 'u1', role: 'agent', teamIds: ['t1'] };
  it('covers by roles, people and teams; null = everyone', () => {
    expect(buttonAudienceCovers(null, person)).toBe(true);
    expect(buttonAudienceCovers({ mode: 'roles', roles: ['agent'] }, person)).toBe(true);
    expect(buttonAudienceCovers({ mode: 'roles', roles: ['manager'] }, person)).toBe(false);
    expect(buttonAudienceCovers({ mode: 'users', userIds: ['u2'] }, person)).toBe(false);
    expect(buttonAudienceCovers({ mode: 'teams', teamIds: ['t1'] }, person)).toBe(true);
    expect(
      buttonAudienceCovers({ mode: 'roles', roles: ['owner'] }, { ...person, role: 'super_admin' }),
    ).toBe(true);
  });
  it('matches a place and its chain / step filter', () => {
    const places = [{ place: 'task' as const, chainId: 'c1', stepKey: 'cut' }, { place: 'tasks' as const }];
    expect(buttonOnPlace(places, 'tasks', {})).toBe(true);
    expect(buttonOnPlace(places, 'task', { chainId: 'c1', stepKey: 'cut' })).toBe(true);
    expect(buttonOnPlace(places, 'task', { chainId: 'c1', stepKey: 'polish' })).toBe(false);
    expect(buttonOnPlace(places, 'lead', {})).toBe(false);
  });
});

describe('tokens', () => {
  it('fills today / now / me and record values, drops empty ones', () => {
    const tokens: Record<string, string> = {
      ...baseTokens({ id: 'u1', name: 'Sonu' }, new Date('2026-11-05T06:30:00Z'), 'Asia/Kolkata'),
      'record.marka': 'SRS',
    };
    expect(tokens.today).toBe('2026-11-05');
    expect(tokens.now).toBe('2026-11-05T12:00');
    expect(
      fillValueMap({ d: '{{today}}', who: '{{me.name}}', m: 'Marka {{record.marka}}', x: '{{lead.name}}', n: 5 }, tokens),
    ).toEqual({ d: '2026-11-05', who: 'Sonu', m: 'Marka SRS', n: 5 });
    expect(unknownTokens({ x: '{{lead.name}}', d: '{{today}}' }, tokens)).toEqual(['lead.name']);
  });
});
