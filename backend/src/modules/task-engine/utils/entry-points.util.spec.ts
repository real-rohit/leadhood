import {
  buildEntryPointViews,
  cleanEntryPoints,
  entryPointGrantsAll,
  outsideFormAudience,
  audienceWith,
} from './entry-points.util';

describe('cleanEntryPoints', () => {
  it('fills defaults and keeps own scope unless all is asked for', () => {
    expect(cleanEntryPoints([{ formId: 'f1' }])).toEqual([
      {
        formId: 'f1',
        label: null,
        canStart: true,
        audience: null,
        entriesScope: 'own',
        showMine: true,
      },
    ]);
    expect(
      cleanEntryPoints([{ formId: 'f1', entriesScope: 'everything' }])[0]
        .entriesScope,
    ).toBe('own');
  });

  it('keeps one row per form, the last one winning', () => {
    const out = cleanEntryPoints([
      { formId: 'f1', label: 'A' },
      { formId: 'f2' },
      { formId: 'f1', label: 'B', entriesScope: 'all' },
    ]);
    expect(out.map((e) => e.formId)).toEqual(['f1', 'f2']);
    expect(out[0]).toMatchObject({ label: 'B', entriesScope: 'all' });
  });

  it('cleans audiences and drops junk', () => {
    const out = cleanEntryPoints([
      { formId: 'f1', audience: { mode: 'users', userIds: ['u1', 'u1', 7, ''] } },
      { formId: 'f2', audience: { mode: 'roles', roles: ['manager', 'boss'] } },
      { formId: 'f3', audience: { mode: 'groups' } },
      { formId: '' },
      'x',
    ]);
    expect(out[0].audience).toEqual({ mode: 'users', userIds: ['u1'] });
    expect(out[1].audience).toEqual({ mode: 'roles', roles: ['manager'] });
    expect(out[2].audience).toBeNull();
    expect(out).toHaveLength(3);
  });

  it('is empty for anything that is not a list', () => {
    expect(cleanEntryPoints(undefined)).toEqual([]);
    expect(cleanEntryPoints({})).toEqual([]);
  });
});

describe('entryPointGrantsAll', () => {
  const base = cleanEntryPoints([{ formId: 'f1', entriesScope: 'all' }])[0];

  it('needs scope all', () => {
    const own = { ...base, entriesScope: 'own' as const };
    expect(entryPointGrantsAll(own, { mode: 'all' }, 'agent', 'u1')).toBe(false);
    expect(entryPointGrantsAll(base, { mode: 'all' }, 'agent', 'u1')).toBe(true);
  });

  it('follows the form audience when the entry point has none', () => {
    const users = { mode: 'users' as const, userIds: ['sonu'] };
    expect(entryPointGrantsAll(base, users, 'agent', 'sonu')).toBe(true);
    expect(entryPointGrantsAll(base, users, 'agent', 'other')).toBe(false);
  });

  it('never lets in someone the form audience keeps out', () => {
    const entry = { ...base, audience: { mode: 'users' as const, userIds: ['sonu'] } };
    const formUsers = { mode: 'users' as const, userIds: ['ram'] };
    expect(entryPointGrantsAll(entry, formUsers, 'agent', 'sonu')).toBe(false);
  });

  it('needs the entry point audience too', () => {
    const entry = { ...base, audience: { mode: 'users' as const, userIds: ['sonu'] } };
    expect(entryPointGrantsAll(entry, { mode: 'all' }, 'agent', 'ram')).toBe(false);
    expect(entryPointGrantsAll(entry, { mode: 'all' }, 'agent', 'sonu')).toBe(true);
  });
});

describe('buildEntryPointViews', () => {
  const forms = [
    { id: 'arr', name: 'Block Arrival', status: 'published', audience: { mode: 'all' as const } },
    { id: 'blk', name: 'Block', status: 'published', audience: { mode: 'all' as const } },
    { id: 'old', name: 'Old', status: 'draft', audience: { mode: 'all' as const } },
  ];
  const sonu = { mode: 'users' as const, userIds: ['sonu'] };
  const chains = [
    {
      id: 'c1',
      entryPoints: cleanEntryPoints([
        { formId: 'arr', label: 'Gaadi aayi', audience: sonu, entriesScope: 'all' },
        { formId: 'blk', audience: sonu, canStart: false, entriesScope: 'all' },
        { formId: 'old' },
      ]),
    },
  ];

  it('gives the covered person buttons with the owner label and scope', () => {
    const v = buildEntryPointViews(chains, forms, 'agent', 'sonu');
    expect(v.map((x) => [x.formId, x.label, x.canStart, x.scope])).toEqual([
      ['arr', 'Gaadi aayi', true, 'all'],
      ['blk', 'Block', false, 'all'],
    ]);
  });

  it('gives nothing to someone the entry point does not cover', () => {
    expect(buildEntryPointViews(chains, forms, 'agent', 'ram')).toEqual([]);
  });

  it('shows the owner every button, and merges one form across chains', () => {
    const two = [
      ...chains,
      { id: 'c2', entryPoints: cleanEntryPoints([{ formId: 'arr', entriesScope: 'own' }]) },
    ];
    const v = buildEntryPointViews(two, forms, 'owner', 'x');
    expect(v.find((x) => x.formId === 'arr')).toMatchObject({
      label: 'Gaadi aayi',
      scope: 'all',
      chainIds: ['c1', 'c2'],
    });
  });
});

describe('outsideFormAudience / audienceWith', () => {
  const members = [
    { id: 'sonu', role: 'agent' },
    { id: 'boss', role: 'manager' },
  ];
  const entry = (audience: any) => ({ ...cleanEntryPoints([{ formId: 'f' }])[0], audience });

  it('names people the form audience keeps out', () => {
    const e = entry({ mode: 'users', userIds: ['sonu', 'boss'] });
    expect(outsideFormAudience(e, { mode: 'users', userIds: ['boss'] }, members)).toEqual({
      roles: [],
      userIds: ['sonu'],
    });
    expect(outsideFormAudience(e, { mode: 'roles', roles: ['agent'] }, members).userIds).toEqual([]);
    expect(outsideFormAudience(e, { mode: 'all' }, members).userIds).toEqual([]);
  });

  it('adds them only where the audience can hold them', () => {
    expect(audienceWith({ mode: 'users', userIds: ['boss'] }, { roles: [], userIds: ['sonu'] })).toEqual({
      mode: 'users',
      userIds: ['boss', 'sonu'],
    });
    expect(audienceWith({ mode: 'roles', roles: ['manager'] }, { roles: [], userIds: ['sonu'] })).toBeNull();
    expect(audienceWith({ mode: 'roles', roles: ['manager'] }, { roles: ['agent'], userIds: [] })).toEqual({
      mode: 'roles',
      roles: ['manager', 'agent'],
    });
  });
});
