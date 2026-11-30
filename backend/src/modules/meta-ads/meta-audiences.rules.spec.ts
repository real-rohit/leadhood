import { createHash } from 'node:crypto';
import {
  AUDIENCE_SCHEMA,
  DEFAULT_AUDIENCE_SETTINGS,
  META_BATCH,
  batches,
  buildLists,
  buildPeople,
  cityToken,
  countryFromAnyPhone,
  diffMembers,
  identifierRow,
  lookalikeDecision,
  lookalikeSpec,
  normaliseEmail,
  pickCountries,
  pickMethod,
  readAudienceSettings,
  rowHash,
  settingsPatch,
  sizeState,
  switchState,
  type AudienceLeadFacts,
  type AudienceSaleFacts,
} from './meta-audiences.rules.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-11-24T10:00:00Z');
const day = 86400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * day);
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

let n = 0;
function lead(over: Partial<AudienceLeadFacts> = {}): AudienceLeadFacts {
  n++;
  return {
    leadId: `lead-${n}`,
    phone: `98250${String(10000 + n).slice(-5)}`,
    email: null,
    name: 'Ramesh Sharma',
    city: null,
    cityCountry: null,
    customerType: null,
    createdAt: ago(100),
    optedOut: false,
    blocked: false,
    vendor: false,
    test: false,
    won: false,
    qualifiedAt: null,
    visitAt: null,
    lostAt: null,
    junk: false,
    lastChatAt: null,
    ...over,
  };
}
function sale(
  leadId: string,
  over: Partial<AudienceSaleFacts> = {},
): AudienceSaleFacts {
  return {
    saleId: `s-${leadId}-${n++}`,
    leadId,
    phone: null,
    saleDate: ago(30),
    value: 50000,
    currency: 'INR',
    valueStanding: 'exact',
    productFamily: 'Granite',
    ...over,
  };
}
const people = (
  leads: AudienceLeadFacts[],
  sales: AudienceSaleFacts[] = [],
  never = { staff: [] as string[], vendors: [] as string[] },
  s = DEFAULT_AUDIENCE_SETTINGS,
) =>
  buildPeople(ORG, leads, sales, never, {
    currency: 'INR',
    valueIncludesEstimated: s.valueIncludesEstimated,
    buyerSince: ago(s.buyerDays),
  }).people;
const seed = (l: ReturnType<typeof buildLists>, key: string) =>
  l.seeds.find((x) => x.key === key);

describe('settings and the switch', () => {
  it('is off until the owner switches it on, and says so', () => {
    expect(readAudienceSettings(undefined).enabled).toBe(false);
    expect(readAudienceSettings({}).enabled).toBe(false);
    expect(switchState(undefined)).toBe('never_set');
    expect(switchState({ lookalikeRatio: 0.02 })).toBe('never_set');
    expect(switchState({ enabled: false })).toBe('off');
    expect(switchState({ enabled: true })).toBe('on');
    expect(readAudienceSettings({ enabled: true }).enabled).toBe(true);
  });

  it('reads the first version keys and clamps values', () => {
    expect(readAudienceSettings({ excludeLost: false }).excludeLostDays).toBe(
      0,
    );
    expect(readAudienceSettings({ excludeLost: true }).excludeLostDays).toBe(
      90,
    );
    const s = readAudienceSettings({
      lookalikeRatio: 0.5,
      buyerDays: 5,
      excludeChattedDays: 999,
      lookalikeCountries: ['in', 'ae', 'bad', 'IN'],
      syncMethod: 'x',
    });
    expect(s.lookalikeRatio).toBe(0.01);
    expect(s.buyerDays).toBe(30);
    expect(s.excludeChattedDays).toBe(365);
    expect(s.lookalikeCountries).toEqual(['IN', 'AE']);
    expect(s.syncMethod).toBe('auto');
  });

  it('a patch keeps only known keys that were given', () => {
    expect(
      settingsPatch({
        enabled: true,
        hotStageIds: ['x'],
        foo: 1,
        seedVisitors: undefined,
      }),
    ).toEqual({ enabled: true });
  });
});

describe('each list has its rule', () => {
  it('buyers, buyers with value, qualified and visitors', () => {
    const buyer = lead();
    const wonNoSale = lead({ won: true });
    const oldBuyer = lead();
    const qual = lead({ qualifiedAt: ago(40) });
    const oldQual = lead({ qualifiedAt: ago(500) });
    const visitor = lead({ visitAt: ago(10), qualifiedAt: ago(10) });
    const noValue = lead();
    const p = people(
      [buyer, wonNoSale, oldBuyer, qual, oldQual, visitor, noValue],
      [
        sale(buyer.leadId),
        sale(oldBuyer.leadId, { saleDate: ago(800) }),
        sale(noValue.leadId, { value: null, valueStanding: 'missing' }),
      ],
    );
    const l = buildLists(p, DEFAULT_AUDIENCE_SETTINGS, NOW);
    const hashOf = (x: AudienceLeadFacts) =>
      p.find((q) => q.leadIds.includes(x.leadId))!.personHash;
    const keys = (k: string) =>
      seed(l, k)!
        .people.map((q) => q.personHash)
        .sort();
    expect(keys('buyers')).toEqual(
      [buyer, wonNoSale, noValue].map(hashOf).sort(),
    );
    expect(keys('buyers_value')).toEqual([hashOf(buyer)]);
    expect(seed(l, 'buyers_value')!.valueBased).toBe(true);
    expect(keys('qualified')).toEqual(
      [buyer, wonNoSale, noValue, qual, visitor].map(hashOf).sort(),
    );
    expect(keys('visitors')).toEqual([hashOf(visitor)]);
    // Won leads can be left out of buyers.
    const strict = buildLists(
      p,
      { ...DEFAULT_AUDIENCE_SETTINGS, wonLeadsAreBuyers: false },
      NOW,
    );
    expect(seed(strict, 'buyers')!.people).toHaveLength(2);
  });

  it('value is the sum of the person sales in the main currency; estimated only when allowed', () => {
    const a = lead();
    const sales = [
      sale(a.leadId, { value: 40000 }),
      sale(a.leadId, { value: 10000, valueStanding: 'estimated' }),
      sale(a.leadId, { value: 999, currency: 'USD' }),
    ];
    expect(people([a], sales)[0].saleValue).toBe(50000);
    const exactOnly = buildPeople(
      ORG,
      [a],
      sales,
      { staff: [], vendors: [] },
      { currency: 'INR', valueIncludesEstimated: false, buyerSince: ago(730) },
    ).people[0];
    expect(exactOnly.saleValue).toBe(40000);
    expect(exactOnly.saleValueSkipped).toBe(2);
  });

  it('leads of one person (same phone) are one person; a sale on another lead counts', () => {
    const a = lead({ phone: '+91 98250 77777', qualifiedAt: ago(5) });
    const b = lead({ phone: '9825077777', createdAt: ago(300) });
    const p = people([a, b], [sale(b.leadId)]);
    expect(p).toHaveLength(1);
    expect(p[0].leadIds.sort()).toEqual([a.leadId, b.leadId].sort());
    expect(p[0].saleValue).toBe(50000);
  });

  it('per product family and customer type only when switched on', () => {
    const ls = [
      lead(),
      lead({ customerType: 'Architect', qualifiedAt: ago(5) }),
    ];
    const p = people(ls, [
      sale(ls[0].leadId, { productFamily: 'Italian Marble' }),
    ]);
    expect(
      buildLists(p, DEFAULT_AUDIENCE_SETTINGS, NOW).seeds.map((s) => s.key),
    ).toEqual(['buyers', 'buyers_value', 'qualified', 'visitors']);
    const on = buildLists(
      p,
      {
        ...DEFAULT_AUDIENCE_SETTINGS,
        seedProductFamilies: true,
        seedCustomerTypes: true,
      },
      NOW,
    );
    expect(seed(on, 'family:italian-marble')!.people).toHaveLength(1);
    expect(seed(on, 'type:architect')!.people).toHaveLength(1);
    expect(seed(on, 'family:italian-marble')!.size).toEqual({
      state: 'too_small',
      people: 1,
      needed: 100,
      text: 'Too small yet: 1 of 100 people',
    });
  });
});

describe('exclusions and people never sent', () => {
  it('opted-out, blocked, vendor, staff and test people are in no list, not even the exclusion', () => {
    const optedOut = lead({ optedOut: true, won: true });
    const optedOutOther = lead({
      phone: optedOut.phone,
      qualifiedAt: ago(3),
      lastChatAt: ago(1),
    });
    const blocked = lead({ blocked: true, lostAt: ago(3) });
    const vendor = lead({ vendor: true, qualifiedAt: ago(3) });
    const vendorByPhone = lead({ qualifiedAt: ago(3) });
    const staff = lead({ won: true });
    const test = lead({ test: true, qualifiedAt: ago(3) });
    const ok = lead({ won: true });
    const p = people(
      [
        optedOut,
        optedOutOther,
        blocked,
        vendor,
        vendorByPhone,
        staff,
        test,
        ok,
      ],
      [],
      {
        staff: [`+91${staff.phone}`],
        vendors: [vendorByPhone.phone!],
      },
    );
    const l = buildLists(
      p,
      {
        ...DEFAULT_AUDIENCE_SETTINGS,
        seedProductFamilies: true,
        seedCustomerTypes: true,
      },
      NOW,
    );
    const everyone = [
      ...l.seeds.flatMap((s) => s.people),
      ...l.exclusion.people,
    ];
    expect(new Set(everyone.map((x) => x.leadIds[0]))).toEqual(
      new Set([ok.leadId]),
    );
    expect(l.keptOut).toMatchObject({
      opted_out: 1,
      blocked: 1,
      vendor: 2,
      staff: 1,
      test: 1,
    });
  });

  it('exclusion parts: customers, recently lost, junk, chatting; junk is in no seed', () => {
    const customer = lead({ won: true });
    const lostNew = lead({ lostAt: ago(10), qualifiedAt: ago(60) });
    const lostOld = lead({ lostAt: ago(200) });
    const junk = lead({ junk: true, qualifiedAt: ago(5) });
    const chatting = lead({ lastChatAt: ago(2) });
    const quiet = lead({ lastChatAt: ago(90) });
    const p = people([customer, lostNew, lostOld, junk, chatting, quiet]);
    const l = buildLists(p, DEFAULT_AUDIENCE_SETTINGS, NOW);
    expect(l.exclusion.parts).toEqual({
      customers: 1,
      lost: 1,
      junk: 1,
      chatting: 1,
    });
    expect(l.exclusion.people).toHaveLength(4);
    expect(
      seed(l, 'qualified')!.people.some((x) => x.leadIds.includes(junk.leadId)),
    ).toBe(false);
    expect(l.junkDroppedFromSeeds).toBe(1);
    // A recently lost qualified lead stays a quality signal in the seed, and is excluded from ads: exclusion wins.
    expect(
      seed(l, 'qualified')!.people.some((x) =>
        x.leadIds.includes(lostNew.leadId),
      ),
    ).toBe(true);
    expect(
      l.exclusion.people.some((x) => x.leadIds.includes(lostNew.leadId)),
    ).toBe(true);
    const off = buildLists(
      p,
      {
        ...DEFAULT_AUDIENCE_SETTINGS,
        excludeCustomers: false,
        excludeLostDays: 0,
        excludeJunk: false,
        excludeChattedDays: 0,
      },
      NOW,
    );
    expect(off.exclusion.people).toHaveLength(0);
    expect(off.exclusion.rule).toBe('Nothing is excluded (all parts are off)');
  });

  it('the newest lead decides whether a person counts as lost', () => {
    const old = lead({
      phone: '9825011111',
      lostAt: ago(20),
      createdAt: ago(100),
    });
    const newer = lead({ phone: '9825011111', createdAt: ago(5) });
    const p = people([old, newer]);
    expect(p[0].lostAt).toBeNull();
  });
});

describe('hashing (Meta normalisation)', () => {
  it('normalises each key before SHA-256; EXTERN_ID is our own hash', () => {
    const p = people([
      lead({
        phone: '+91 98250-12345',
        email: '  Ramesh.S@Example.COM ',
        name: 'Ramesh Kumar Sharma',
        city: 'New Delhi',
        cityCountry: 'IN',
      }),
    ])[0];
    const row = identifierRow(p, false);
    expect(row).toHaveLength(AUDIENCE_SCHEMA.length);
    expect(row[0]).toBe(p.personHash);
    expect(row[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(row[1]).toBe(sha('919825012345'));
    expect(row[2]).toBe(sha('ramesh.s@example.com'));
    expect(row[3]).toBe(sha('ramesh'));
    expect(row[4]).toBe(sha('sharma'));
    expect(row[5]).toBe(sha('newdelhi'));
    expect(row[6]).toBe(sha('in'));
    expect(JSON.stringify(row)).not.toMatch(/9825012345|ramesh|delhi/i);
  });

  it('unknown keys are empty strings; value-based rows end with the value', () => {
    const p = people(
      [lead({ name: '9825012345', email: 'not-an-email' })],
      [],
    )[0];
    p.saleValue = 1234.567;
    const row = identifierRow(p, true);
    expect(row.slice(2, 6)).toEqual(['', '', '', '']);
    // Country from the phone when no city says it.
    expect(row[6]).toBe(sha('in'));
    expect(row[7]).toBe(1234.57);
  });

  it('helpers', () => {
    expect(normaliseEmail(' A@B.co ')).toBe('a@b.co');
    expect(normaliseEmail('a@b')).toBeNull();
    expect(cityToken('São Paulo')).toBe('saopaulo');
    expect(cityToken('मुंबई')).toBeNull();
    expect(countryFromAnyPhone('+971 50 123 4567')).toBe('AE');
    expect(countryFromAnyPhone('9825012345')).toBe('IN');
    expect(countryFromAnyPhone('123')).toBeNull();
  });
});

describe('incremental sync', () => {
  const row = (h: string, v = 'x') => ({
    personHash: h,
    rowHash: rowHash([h, v]),
    payload: [h, v],
  });
  it('adds new people, removes gone people, re-sends a changed row, nothing twice', () => {
    const cur = [row('a'), row('b'), row('c')];
    const want = [row('a'), row('c', 'new email'), row('d')];
    const d = diffMembers(want, cur);
    expect(d.add.map((m) => m.personHash).sort()).toEqual(['c', 'd']);
    expect(d.remove.map((m) => m.personHash).sort()).toEqual(['b', 'c']);
    expect(d.remove.find((m) => m.personHash === 'c')!.payload).toEqual([
      'c',
      'x',
    ]);
    expect(d.unchanged).toBe(1);
    expect(diffMembers(want, want)).toEqual({
      add: [],
      remove: [],
      unchanged: 3,
    });
  });

  it('batches of at most 10,000', () => {
    const b = batches(Array.from({ length: 25_001 }, (_, i) => i));
    expect(b.map((x) => x.length)).toEqual([META_BATCH, META_BATCH, 5001]);
    expect(batches([])).toEqual([]);
  });

  it('auto uses replace only for audiences in an active ad set', () => {
    expect(pickMethod('auto', false, false)).toBe('incremental');
    expect(pickMethod('auto', true, false)).toBe('replace');
    expect(pickMethod('incremental', true, false)).toBe('incremental');
    expect(pickMethod('replace', false, true)).toBe('replace');
  });
});

describe('minimum sizes and lookalikes', () => {
  it('too small in plain words', () => {
    expect(sizeState(99, 100)).toEqual({
      state: 'too_small',
      people: 99,
      needed: 100,
      text: 'Too small yet: 99 of 100 people',
    });
    expect(sizeState(100, 100).state).toBe('ok');
  });

  it('countries come from where the business sells (100+ people and 5 %+ each)', () => {
    const mk = (c: string, k: number) =>
      Array.from({ length: k }, () => ({ country: c }) as any);
    const r = pickCountries(
      [...mk('IN', 900), ...mk('AE', 120), ...mk('GB', 40), ...mk('US', 100)],
      [],
    );
    expect(r.countries).toEqual(['IN', 'AE', 'US']);
    expect(r.byCountry).toEqual({ IN: 900, AE: 120, GB: 40, US: 100 });
    expect(pickCountries(mk('IN', 50), []).countries).toEqual([]);
    expect(pickCountries(mk('IN', 50), ['AE']).countries).toEqual(['AE']);
  });

  it('spec: countries in the spec up to v26, on the ad set from v27', () => {
    expect(lookalikeSpec(0.02, ['IN'], 'v23.0')).toEqual({
      ratio: 0.02,
      allow_international_seeds: false,
      country: 'IN',
    });
    expect(lookalikeSpec(0.02, ['IN', 'AE'], 'v23.0')).toEqual({
      ratio: 0.02,
      allow_international_seeds: false,
      location_spec: { geo_locations: { countries: ['IN', 'AE'] } },
    });
    expect(lookalikeSpec(0.02, ['IN'], 'v27.0')).toEqual({
      ratio: 0.02,
      allow_international_seeds: false,
    });
  });

  it('made once the seed has 100 on Meta; made again only when the spec changes or an unused seed moved a lot', () => {
    const base = {
      exists: false,
      seedPeople: 150,
      seedOnMeta: 150,
      countries: ['IN'],
      prevSpec: null,
      ratio: 0.01,
      seedSizeAtCreation: null,
      changedSinceCreation: 0,
      usedByActiveAdSet: false,
      recreateChangePct: 50,
    };
    expect(lookalikeDecision({ ...base, seedOnMeta: 99 }).action).toBe('none');
    expect(lookalikeDecision({ ...base, countries: [] }).action).toBe('none');
    expect(lookalikeDecision(base).action).toBe('create');
    const made = {
      ...base,
      exists: true,
      prevSpec: { ratio: 0.01, countries: ['IN'] },
      seedSizeAtCreation: 150,
    };
    expect(lookalikeDecision(made).action).toBe('none');
    expect(lookalikeDecision({ ...made, ratio: 0.02 }).action).toBe('recreate');
    expect(lookalikeDecision({ ...made, countries: ['IN', 'AE'] }).action).toBe(
      'recreate',
    );
    expect(
      lookalikeDecision({ ...made, changedSinceCreation: 80 }).action,
    ).toBe('recreate');
    // In an active ad set Meta refreshes it every 3 days: not made again for seed changes.
    expect(
      lookalikeDecision({
        ...made,
        changedSinceCreation: 80,
        usedByActiveAdSet: true,
      }).action,
    ).toBe('none');
  });
});
